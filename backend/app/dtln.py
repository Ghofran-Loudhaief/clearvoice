"""Débruitage de la voix par le réseau de neurones DTLN, exécuté en local.

DTLN (« Dual-signal Transformation LSTM Network », N. Westhausen, licence MIT) sépare
la voix du bruit bien mieux que RNNoise quand le bruit est fort ou changeant (train,
rue, foule). Il travaille en 16 kHz, par blocs de 32 ms avancés de 8 ms :

1. premier réseau : à partir du spectre du bloc, il estime un masque qui garde la voix ;
2. second réseau : il affine le bloc obtenu, directement sur la forme d'onde.

Le son est lu et écrit par morceaux : la mémoire utilisée ne dépend pas de la durée.
"""
from __future__ import annotations

import threading
from pathlib import Path

from .config import settings

SAMPLE_RATE = 16000
BLOCK = 512  # 32 ms
SHIFT = 128  # 8 ms
MODEL_FILES = ("dtln_1.onnx", "dtln_2.onnx")
# Le réseau a besoin de quelques secondes pour « apprendre » le bruit ambiant. On lui fait
# donc d'abord écouter le début du fichier (lu à l'envers), sans garder ce qu'il produit :
# le vrai passage commence avec un réseau déjà réglé. Utile surtout pour les fichiers courts.
WARMUP_SECONDS = 3.0

_lock = threading.Lock()
_sessions = None


def available() -> bool:
    """Vrai si les bibliothèques et les deux fichiers du modèle sont présents."""
    try:
        import numpy  # noqa: F401
        import onnxruntime  # noqa: F401
    except ImportError:
        return False
    return all((settings.models_dir / name).exists() for name in MODEL_FILES)


def _load():
    global _sessions
    with _lock:
        if _sessions is None:
            import onnxruntime as ort

            options = ort.SessionOptions()
            options.intra_op_num_threads = 1
            options.inter_op_num_threads = 1
            _sessions = tuple(
                ort.InferenceSession(
                    str(settings.models_dir / name), options, providers=["CPUExecutionProvider"]
                )
                for name in MODEL_FILES
            )
    return _sessions


class _Channel:
    """État d'un canal : mémoire des deux réseaux et tampons de recouvrement."""

    def __init__(self, np, first, second):
        self.np = np
        self.first, self.second = first, second
        self.names1 = [i.name for i in first.get_inputs()]
        self.names2 = [i.name for i in second.get_inputs()]
        self.state1 = np.zeros([d or 1 for d in first.get_inputs()[1].shape], np.float32)
        self.state2 = np.zeros([d or 1 for d in second.get_inputs()[1].shape], np.float32)
        self.block = np.zeros(BLOCK, np.float32)
        self.out = np.zeros(BLOCK, np.float32)

    def step(self, samples):
        """Reçoit 8 ms de son bruité, renvoie 8 ms de son nettoyé (retard : 24 ms)."""
        np = self.np
        self.block[:-SHIFT] = self.block[SHIFT:]
        self.block[-SHIFT:] = samples
        spectrum = np.fft.rfft(self.block)
        magnitude = np.abs(spectrum).astype(np.float32)[None, None, :]
        mask, self.state1 = self.first.run(None, {self.names1[0]: magnitude, self.names1[1]: self.state1})
        estimate = np.fft.irfft(spectrum * mask[0, 0], BLOCK).astype(np.float32)[None, None, :]
        refined, self.state2 = self.second.run(None, {self.names2[0]: estimate, self.names2[1]: self.state2})
        self.out[:-SHIFT] = self.out[SHIFT:]
        self.out[-SHIFT:] = 0
        self.out += refined[0, 0]
        return self.out[:SHIFT].copy()


def _warm_up(np, fin, states, channels: int, total: int) -> None:
    wanted = int(WARMUP_SECONDS * SAMPLE_RATE) // SHIFT * SHIFT
    count = min(total, wanted) // SHIFT * SHIFT
    if count == 0:
        return
    head = np.frombuffer(fin.read(count * channels * 4), np.float32).reshape(count, channels)
    fin.seek(0)
    # Aller-retour sur le début (… à l'endroit, puis à l'envers) pour finir pile sur le
    # premier échantillon : l'enchaînement avec le vrai passage est continu.
    pieces, length, backwards = [], 0, True
    while length < wanted:
        pieces.append(head[::-1] if backwards else head)
        length += count
        backwards = not backwards
    primer = np.concatenate(pieces[::-1])
    for start in range(0, len(primer), SHIFT):
        for c in range(channels):
            states[c].step(primer[start:start + SHIFT, c])


def process(src: Path, dst: Path, channels: int) -> None:
    """Nettoie un fichier PCM brut (flottants 32 bits, 16 kHz, canaux entrelacés)."""
    import numpy as np

    first, second = _load()
    states = [_Channel(np, first, second) for _ in range(channels)]
    delay = BLOCK - SHIFT  # le son nettoyé sort avec 24 ms de retard : on le recale
    frame_bytes = SHIFT * channels * 4
    total = src.stat().st_size // (channels * 4)
    written = -delay
    with src.open("rb") as fin, dst.open("wb") as fout:
        _warm_up(np, fin, states, channels, total)
        while written < total:
            raw = fin.read(frame_bytes)
            frame = np.zeros(SHIFT * channels, np.float32)
            got = np.frombuffer(raw[: len(raw) // 4 * 4], np.float32)
            frame[: len(got)] = got
            frame = frame.reshape(SHIFT, channels)
            cleaned = np.stack([states[c].step(frame[:, c]) for c in range(channels)], axis=1)
            if written < 0:
                cleaned = cleaned[min(SHIFT, -written):]
                written = min(0, written + SHIFT)
            keep = min(len(cleaned), total - written)
            if keep > 0:
                fout.write(cleaned[:keep].astype(np.float32).tobytes())
                written += keep
