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

from .config import settings

RNNOISE_MODEL = "sh.rnnn"  # parole / bruits d'environnement variés

# Part de signal débruité réinjectée. En dessous de 1, on conserve un peu
# d'ambiance : la voix reste naturelle et on évite l'effet « robot ».
STRENGTH_MIX = {"light": 0.72, "balanced": 0.9, "strong": 1.0}

TARGET_PEAK_DB = -1.5
MAX_GAIN_DB = 12.0


class AudioError(Exception):
    """Erreur présentable à l'utilisateur."""


@dataclass
class AudioInfo:
    duration: float
    channels: int
    sample_rate: int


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


def denoise(src: Path, dst: Path, strength: str = "balanced") -> AudioInfo:
    """Produit un vrai fichier WAV nettoyé (48 kHz, 16 bits). `src` n'est jamais modifié."""
    info = probe(src)
    check_duration(info)

    model = settings.models_dir / RNNOISE_MODEL
    if not model.exists():
        raise AudioError("Le modèle de réduction de bruit est manquant sur le serveur.")

    mix = STRENGTH_MIX.get(strength, STRENGTH_MIX["balanced"])
    channels = 2 if info.channels >= 2 else 1
    stage = dst.with_name(dst.stem + "_stage.wav")

    # Étape 1 : coupe-bas doux (ronflements, vibrations) puis RNNoise.
    # RNNoise travaille en 48 kHz ; le modèle est référencé en relatif (cwd)
    # pour éviter tout souci d'échappement de chemin, notamment sous Windows.
    filters = f"highpass=f=70,aresample=48000,arnndn=m={RNNOISE_MODEL}:mix={mix}"
    res = _run(
        [
            settings.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(src.resolve()), "-vn", "-map", "0:a:0",
            "-af", filters, "-ac", str(channels), "-ar", "48000",
            "-c:a", "pcm_f32le", str(stage.resolve()),
        ],
        cwd=settings.models_dir,
    )
    if res.returncode != 0 or not stage.exists():
        raise AudioError("Le nettoyage a échoué sur ce fichier. Essayez un autre format.")

    # Étape 2 : simple remise à niveau (gain constant, sans compression) pour
    # une écoute confortable sans modifier la dynamique naturelle de la voix.
    gain = 0.0
    peak = _max_volume(stage)
    if peak is not None and peak > -70:
        gain = max(-MAX_GAIN_DB, min(MAX_GAIN_DB, TARGET_PEAK_DB - peak))
    res = _run(
        [
            settings.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(stage), "-af", f"volume={gain:.2f}dB",
            "-c:a", "pcm_s16le", str(dst),
        ]
    )
    stage.unlink(missing_ok=True)
    if res.returncode != 0 or not dst.exists():
        raise AudioError("Le nettoyage a échoué sur ce fichier. Essayez un autre format.")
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
