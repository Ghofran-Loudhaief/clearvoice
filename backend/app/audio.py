"""Traitements audio réels, exécutés en local avec FFmpeg.

Le débruitage repose sur RNNoise (réseau de neurones récurrent spécialisé dans
la voix), via le filtre `arnndn` de FFmpeg. Rien ne quitte la machine.
"""
from __future__ import annotations

import asyncio
import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

from . import dtln, lalal
from .config import settings

# Modèle « beguiling-drafter » : sur nos essais, il préserve la voix là où le modèle
# précédent (sh) l'étouffait (voix téléphonique, enregistrements anciens ou très bruités).
RNNOISE_MODEL = "bd.rnnn"

# Deux moteurs de débruitage, tous deux exécutés en local :
# - RNNoise (filtre `arnndn` de FFmpeg) : très rapide, efficace sur les bruits réguliers ;
# - DTLN (voir dtln.py) : plus lent, mais bien meilleur sur les bruits forts ou changeants.
#
# RNNOISE_PASSES : passages successifs de RNNoise et part de signal débruité gardée à chacun.
# Le second passage retire le bruit laissé par le premier, surtout dans les pauses.
# AMBIENCE : part du son d'origine réinjectée après DTLN, pour un rendu moins « studio ».
STRENGTHS = ("light", "balanced", "strong")
ONLINE = "online"  # niveau « Maximum » : service en ligne LALAL.AI, sur choix explicite de l'utilisateur
RNNOISE_PASSES = {"light": (1.0, 0.5), "balanced": (1.0, 0.5), "strong": (1.0, 1.0)}
DTLN_LEVELS = {"balanced": 0.03, "strong": 0.0}  # niveau -> AMBIENCE
CROSSOVER_HZ = 7500  # DTLN traite la voix jusqu'à 8 kHz ; RNNoise garde les aigus au-delà

TARGET_PEAK_DB = -1.5
MAX_GAIN_DB = 12.0


class AudioError(Exception):
    """Erreur présentable à l'utilisateur."""


@dataclass
class AudioInfo:
    duration: float
    channels: int
    sample_rate: int
    # Renseigné quand le service en ligne a échoué et que le nettoyage local a pris le relais.
    fallback_reason: str = ""


def _run(cmd: list[str], cwd: Path | None = None, timeout: int = 1800) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            cmd, cwd=cwd, capture_output=True, text=True, errors="replace", timeout=timeout
        )
    except FileNotFoundError as exc:
        raise AudioError(
            "FFmpeg est introuvable sur le serveur. Installez FFmpeg puis relancez ClearVoice."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise AudioError("Le traitement a pris trop de temps. Essayez un fichier plus court.") from exc


def probe(path: Path) -> AudioInfo:
    """Vérifie que le fichier contient bien de l'audio lisible et renvoie ses infos."""
    res = _run(
        [
            settings.ffprobe, "-v", "error", "-select_streams", "a:0",
            "-show_entries", "stream=channels,sample_rate,duration:format=duration",
            "-of", "json", str(path),
        ],
        timeout=120,
    )
    try:
        data = json.loads(res.stdout or "{}")
        stream = data["streams"][0]
    except (json.JSONDecodeError, KeyError, IndexError) as exc:
        raise AudioError(
            "Ce fichier ne contient pas d'audio lisible. Essayez un fichier WAV, MP3 ou M4A."
        ) from exc

    duration = 0.0
    for raw in (stream.get("duration"), data.get("format", {}).get("duration")):
        try:
            duration = float(raw)
            if duration > 0:
                break
        except (TypeError, ValueError):
            continue
    if duration <= 0:
        # Certains enregistrements du navigateur (WebM) n'ont pas de durée dans l'en-tête.
        duration = _decode_duration(path)

    return AudioInfo(
        duration=duration,
        channels=int(stream.get("channels") or 1),
        sample_rate=int(stream.get("sample_rate") or 48000),
    )


def _decode_duration(path: Path) -> float:
    res = _run([settings.ffmpeg, "-hide_banner", "-i", str(path), "-vn", "-f", "null", "-"])
    times = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", res.stderr)
    if not times:
        raise AudioError("Impossible de lire ce fichier audio.")
    h, m, s = times[-1]
    return int(h) * 3600 + int(m) * 60 + float(s)


def check_duration(info: AudioInfo) -> None:
    if info.duration < 0.3:
        raise AudioError("Cet audio est trop court pour être traité.")
    if info.duration > settings.max_duration_minutes * 60:
        raise AudioError(
            f"Cet audio dépasse la durée maximale de {settings.max_duration_minutes} minutes."
        )


def _max_volume(path: Path) -> float | None:
    res = _run(
        [settings.ffmpeg, "-hide_banner", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"]
    )
    match = re.search(r"max_volume:\s*(-?\d+(?:\.\d+)?) dB", res.stderr)
    return float(match.group(1)) if match else None


def _rnnoise(strength: str) -> str:
    passes = RNNOISE_PASSES.get(strength, RNNOISE_PASSES["balanced"])
    return ",".join(f"arnndn=m={RNNOISE_MODEL}:mix={mix}" for mix in passes)


def _clean_with_dtln(src: Path, workdir: Path, channels: int) -> Path | None:
    """Passe la voix dans DTLN. Renvoie le son nettoyé (PCM brut 16 kHz), ou None en cas d'échec."""
    noisy, cleaned = workdir / "dtln_in.f32", workdir / "dtln_out.f32"
    try:
        res = _run(
            [
                settings.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                "-i", str(src), "-vn", "-map", "0:a:0", "-af", "highpass=f=70",
                "-ac", str(channels), "-ar", str(dtln.SAMPLE_RATE), "-f", "f32le", str(noisy),
            ]
        )
        if res.returncode != 0 or not noisy.exists():
            return None
        dtln.process(noisy, cleaned, channels)
        return cleaned
    except Exception:  # bibliothèque absente, mémoire insuffisante… : RNNoise prend le relais
        cleaned.unlink(missing_ok=True)
        return None
    finally:
        noisy.unlink(missing_ok=True)


def denoise(src: Path, dst: Path, strength: str = "balanced") -> AudioInfo:
    """Produit un vrai fichier nettoyé (48 kHz, 16 bits). `src` n'est jamais modifié.

    L'extension de `dst` choisit le format : `.wav`, ou `.flac` (sans perte lui aussi,
    mais plusieurs fois plus léger, donc plus rapide à renvoyer au navigateur).
    """
    info = probe(src)
    check_duration(info)

    model = settings.models_dir / RNNOISE_MODEL
    if not model.exists():
        raise AudioError("Le modèle de réduction de bruit est manquant sur le serveur.")

    channels = 2 if info.channels >= 2 else 1
    layout = "stereo" if channels == 2 else "mono"
    stage = dst.with_name(dst.stem + "_stage.wav")
    inputs = ["-i", str(src.resolve())]
    # Coupe-bas doux (ronflements, vibrations), puis passage en 48 kHz, la cadence de RNNoise.
    prepare = f"[0:a:0]highpass=f=70,aresample=48000,aformat=channel_layouts={layout}"

    voice = None
    online = None
    if strength == ONLINE:
        online = dst.with_name("online_voice")
        try:
            lalal.clean_voice(src, online)
            inputs = ["-i", str(online.resolve())]
        except lalal.LalalError as exc:
            # Le service en ligne passe en premier ; s'il échoue, le meilleur niveau local prend le relais.
            online.unlink(missing_ok=True)
            online = None
            info.fallback_reason = str(exc)
            strength = "strong"
    if online is None and strength in DTLN_LEVELS and dtln.available():
        voice = _clean_with_dtln(src, dst.parent, channels)

    if online is not None:
        # Le service a déjà nettoyé la voix : il ne reste qu'à la mettre au format de ClearVoice.
        graph = f"[0:a:0]aresample=48000,aformat=channel_layouts={layout}[clean]"
    elif voice is None:
        graph = f"{prepare},{_rnnoise(strength)}[clean]"
    else:
        inputs += ["-f", "f32le", "-ar", str(dtln.SAMPLE_RATE), "-ac", str(channels), "-i", str(voice.resolve())]
        parts = [f"[1:a]aresample=48000,aformat=channel_layouts={layout}[voice]"]
        mix = ["[voice]"]
        ambience = DTLN_LEVELS[strength]
        wideband = info.sample_rate > dtln.SAMPLE_RATE
        if wideband and ambience:
            parts.append(f"{prepare},asplit[forhigh][foramb]")
        if wideband:
            # Les aigus au-delà de 8 kHz (l'« air » de la voix) viennent de RNNoise.
            source = "[forhigh]" if ambience else prepare
            cut = f"highpass=f={CROSSOVER_HZ}:p=2"
            parts.append(f"{source}{'' if ambience else ','}{_rnnoise('strong')},{cut},{cut}[high]")
            mix.append("[high]")
        if ambience:
            source = "[foramb]" if wideband else prepare + ","
            parts.append(f"{source}volume={ambience}[amb]")
            mix.append("[amb]")
        if len(mix) > 1:
            parts.append(f"{''.join(mix)}amix=inputs={len(mix)}:normalize=0[clean]")
        else:
            parts[0] = parts[0].replace("[voice]", "[clean]")
        graph = ";".join(parts)

    # Le niveau maximal est mesuré dans la même passe, sur une copie du signal :
    # pas besoin de relire le fichier ensuite. Le modèle RNNoise est référencé en
    # relatif (cwd) pour éviter tout souci d'échappement de chemin, notamment sous Windows.
    graph += ";[clean]asplit[out][probe];[probe]volumedetect[level]"
    res = _run(
        [
            settings.ffmpeg, "-hide_banner", "-nostats", "-y", *inputs,
            "-vn", "-filter_complex", graph,
            "-map", "[out]", "-ar", "48000", "-c:a", "pcm_f32le", str(stage.resolve()),
            "-map", "[level]", "-f", "null", "-",
        ],
        cwd=settings.models_dir,
    )
    for temporary in (voice, online):
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    if res.returncode != 0 or not stage.exists():
        raise AudioError("Le nettoyage a échoué sur ce fichier. Essayez un autre format.")

    # Étape 2 : simple remise à niveau (gain constant, sans compression) pour
    # une écoute confortable sans modifier la dynamique naturelle de la voix.
    gain = 0.0
    match = re.search(r"max_volume:\s*(-?\d+(?:\.\d+)?) dB", res.stderr)
    peak = float(match.group(1)) if match else _max_volume(stage)
    if peak is not None and peak > -70:
        gain = max(-MAX_GAIN_DB, min(MAX_GAIN_DB, TARGET_PEAK_DB - peak))
    if dst.suffix.lower() == ".flac":
        codec = ["-c:a", "flac", "-sample_fmt", "s16", "-compression_level", "2"]
    else:
        codec = ["-c:a", "pcm_s16le"]
    res = _run(
        [
            settings.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(stage), "-af", f"volume={gain:.2f}dB", *codec, str(dst),
        ]
    )
    stage.unlink(missing_ok=True)
    if res.returncode != 0 or not dst.exists():
        raise AudioError("Le nettoyage a échoué sur ce fichier. Essayez un autre format.")
    return info


def to_wav(src: Path, dst: Path) -> AudioInfo:
    """Sert au téléchargement WAV de l'audio nettoyé."""
    info = probe(src)
    check_duration(info)
    res = _run(
        [
            settings.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(src), "-vn", "-map", "0:a:0", "-c:a", "pcm_s16le", str(dst),
        ]
    )
    if res.returncode != 0 or not dst.exists():
        raise AudioError("La conversion en WAV a échoué.")
    return info


def to_mp3(src: Path, dst: Path) -> AudioInfo:
    """Sert au téléchargement MP3 et à l'extraction du son d'une vidéo."""
    info = probe(src)
    check_duration(info)
    res = _run(
        [
            settings.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(src), "-vn", "-map", "0:a:0",
            "-c:a", "libmp3lame", "-b:a", "192k", str(dst),
        ]
    )
    if res.returncode != 0 or not dst.exists():
        raise AudioError("La conversion en MP3 a échoué.")
    return info


def _audio_codec(path: Path) -> str:
    res = _run(
        [
            settings.ffprobe, "-v", "error", "-select_streams", "a:0",
            "-show_entries", "stream=codec_name", "-of", "csv=p=0", str(path),
        ],
        timeout=120,
    )
    return res.stdout.strip().lower()


def extract_audio(src: Path, workdir: Path) -> tuple[Path, AudioInfo, str]:
    """Sort la piste son d'une vidéo. Renvoie (fichier, infos, type MIME).

    Quand le son est déjà en AAC (cas des MP4/MOV), il est recopié tel quel :
    c'est quasi instantané, sans perte de qualité, et cela ne demande presque
    aucune puissance au serveur. Sinon, il est converti en MP3.
    """
    info = probe(src)
    check_duration(info)
    if _audio_codec(src) == "aac":
        dst = workdir / "audio.m4a"
        res = _run(
            [
                settings.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                "-i", str(src), "-vn", "-map", "0:a:0",
                "-c:a", "copy", "-movflags", "+faststart", str(dst),
            ]
        )
        if res.returncode == 0 and dst.exists() and dst.stat().st_size > 1024:
            return dst, info, "audio/mp4"
        dst.unlink(missing_ok=True)
    dst = workdir / "audio.mp3"
    to_mp3(src, dst)
    return dst, info, "audio/mpeg"


# --- Préparation pour la transcription -------------------------------------

CHUNK_SECONDS = 300  # segments d'environ 5 minutes
CHUNK_SEARCH = 25  # on cherche une pause à ± 25 s de chaque frontière


def _silences(path: Path) -> list[float]:
    """Milieux des pauses détectées, pour couper entre deux phrases plutôt qu'au milieu d'un mot."""
    res = _run(
        [
            settings.ffmpeg, "-hide_banner", "-i", str(path), "-vn",
            "-af", "silencedetect=noise=-35dB:d=0.3", "-f", "null", "-",
        ]
    )
    starts = [float(x) for x in re.findall(r"silence_start: (-?\d+(?:\.\d+)?)", res.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: (-?\d+(?:\.\d+)?)", res.stderr)]
    return [(s + e) / 2 for s, e in zip(starts, ends)]


def split_points(duration: float, silences: list[float]) -> list[float]:
    points: list[float] = []
    target = float(CHUNK_SECONDS)
    while target < duration - 20:
        near = [s for s in silences if abs(s - target) <= CHUNK_SEARCH]
        cut = min(near, key=lambda s: abs(s - target)) if near else target
        points.append(cut)
        target = cut + CHUNK_SECONDS
    return points


def prepare_for_transcription(src: Path, workdir: Path) -> tuple[AudioInfo, list[Path]]:
    """Convertit l'audio en segments MP3 mono légers, adaptés à l'envoi à Gemini."""
    info = probe(src)
    check_duration(info)

    points = split_points(info.duration, _silences(src)) if info.duration > CHUNK_SECONDS + 20 else []
    bounds = [0.0, *points, info.duration + 1]

    chunks: list[Path] = []
    for i in range(len(bounds) - 1):
        out = workdir / f"segment_{i:03d}.mp3"
        res = _run(
            [
                settings.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                "-i", str(src), "-ss", f"{bounds[i]:.3f}", "-to", f"{bounds[i + 1]:.3f}",
                "-vn", "-map", "0:a:0", "-ac", "1", "-ar", "16000",
                "-c:a", "libmp3lame", "-b:a", "48k", str(out),
            ]
        )
        if res.returncode != 0 or not out.exists():
            raise AudioError("Impossible de préparer cet audio pour la transcription.")
        if out.stat().st_size > 1024:
            chunks.append(out)
    if not chunks:
        raise AudioError("Cet audio est vide.")
    return info, chunks


async def run_blocking(func, *args):
    return await asyncio.to_thread(func, *args)
