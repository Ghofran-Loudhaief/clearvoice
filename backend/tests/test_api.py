"""Tests automatiques du serveur (lancés par l'intégration continue).

Ils n'appellent jamais Google : la clé est vidée avant le chargement de l'application.
"""
import os
import subprocess

os.environ["GEMINI_API_KEY"] = ""
os.environ["LALAL_LICENSE_KEY"] = ""

import pytest
from fastapi.testclient import TestClient

from app.audio import split_points
from app.gemini import rank_models, split_text
from app.main import app

client = TestClient(app)


@pytest.fixture(scope="session")
def noisy_wav(tmp_path_factory):
    """Trois secondes de son synthétique (une note + du souffle), fabriquées avec FFmpeg."""
    path = tmp_path_factory.mktemp("audio") / "essai.wav"
    subprocess.run(
        [
            "ffmpeg", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "sine=frequency=220:duration=3",
            "-f", "lavfi", "-i", "anoisesrc=d=3:c=pink:a=0.2",
            "-filter_complex", "amix=inputs=2:normalize=0", str(path),
        ],
        check=True,
    )
    return path


def test_status():
    data = client.get("/api/status").json()
    assert data["ready"] is True
    assert data["transcription_available"] is False


def test_denoise_returns_a_real_wav(noisy_wav):
    with noisy_wav.open("rb") as f:
        res = client.post("/api/denoise", files={"file": ("essai.wav", f)}, data={"strength": "balanced"})
    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/wav"
    assert res.content[:4] == b"RIFF" and len(res.content) > 100_000


def test_denoise_can_answer_in_flac_and_convert_back_to_wav(noisy_wav):
    with noisy_wav.open("rb") as f:
        wav = client.post("/api/denoise", files={"file": ("essai.wav", f)}, data={"strength": "balanced"})
    with noisy_wav.open("rb") as f:
        flac = client.post(
            "/api/denoise", files={"file": ("essai.wav", f)}, data={"strength": "balanced", "format": "flac"}
        )
    assert flac.status_code == 200
    assert flac.headers["content-type"] == "audio/flac"
    assert flac.content[:4] == b"fLaC"
    assert len(flac.content) < len(wav.content)

    back = client.post("/api/convert", files={"file": ("audio.flac", flac.content)}, data={"format": "wav"})
    assert back.status_code == 200
    # Sans perte : on retrouve exactement les mêmes échantillons que la réponse WAV directe.
    assert back.content[-4096:] == wav.content[-4096:]
    assert abs(len(back.content) - len(wav.content)) < 200


def test_denoise_rejects_unknown_format():
    res = client.post("/api/denoise", files={"file": ("notes.txt", b"bonjour")})
    assert res.status_code == 415


def test_denoise_rejects_fake_audio():
    res = client.post("/api/denoise", files={"file": ("faux.wav", b"ceci n'est pas un son")})
    assert res.status_code == 422


def test_convert_to_mp3(noisy_wav):
    with noisy_wav.open("rb") as f:
        res = client.post("/api/convert", files={"file": ("essai.wav", f)})
    assert res.status_code == 200 and res.headers["content-type"] == "audio/mpeg"


def test_gemini_features_need_a_key(noisy_wav):
    with noisy_wav.open("rb") as f:
        assert client.post("/api/transcribe", files={"file": ("essai.wav", f)}).status_code == 503
    assert client.post("/api/translate", json={"text": "Bonjour", "target": "en"}).status_code == 503
    assert client.post("/api/summarize", json={"text": "x" * 50}).status_code == 503


def test_export_pdf_french_and_arabic():
    for text in ("Résumé\n- Premier point.\n- Second point.", "ملخص\n- النقطة الأولى."):
        res = client.post("/api/export-pdf", json={"title": "Réunion", "text": text})
        assert res.status_code == 200 and res.content[:5] == b"%PDF-"
    assert client.post("/api/export-pdf", json={"title": "x", "text": " "}).status_code == 422


def test_only_general_flash_models_are_kept():
    names = ["gemini-2.5-flash-preview-tts", "gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite", "gemini-2.5-flash-image"]
    assert rank_models(names) == ["gemini-2.5-flash", "gemini-2.5-flash-lite"]


def test_long_text_is_split_without_loss():
    text = "\n".join(f"Paragraphe {i} " + "mot " * 300 for i in range(20))
    blocks = split_text(text)
    assert len(blocks) > 1 and all(len(b) <= 6000 for b in blocks)
    assert "\n".join(blocks) == text


def test_long_audio_is_cut_on_pauses():
    assert split_points(200, []) == []  # audio court : un seul morceau
    assert split_points(700, [295.0]) == [295.0, 595.0]  # coupe sur la pause proche de 5 min


def test_video_audio_is_extracted_without_reencoding(tmp_path):
    video = tmp_path / "reunion.mp4"
    subprocess.run(
        [
            "ffmpeg", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "testsrc=d=2:s=160x120:r=10",
            "-f", "lavfi", "-i", "sine=frequency=330:duration=2",
            "-c:v", "mpeg4", "-c:a", "aac", "-shortest", str(video),
        ],
        check=True,
    )
    with video.open("rb") as f:
        res = client.post("/api/extract-audio", files={"file": ("reunion.mp4", f)})
    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/mp4"  # piste AAC recopiée telle quelle


def test_video_without_sound_is_refused(tmp_path):
    video = tmp_path / "muet.mp4"
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=d=1:s=160x120:r=10", "-c:v", "mpeg4", str(video)],
        check=True,
    )
    with video.open("rb") as f:
        res = client.post("/api/extract-audio", files={"file": ("muet.mp4", f)})
    assert res.status_code == 422


def test_sound_extracted_by_the_browser_is_accepted(tmp_path):
    # Le navigateur n'envoie que le son de la vidéo (AAC brut) : le serveur le range en M4A.
    sound = tmp_path / "reunion.aac"
    subprocess.run(
        [
            "ffmpeg", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "sine=frequency=330:duration=2",
            "-c:a", "aac", "-f", "adts", str(sound),
        ],
        check=True,
    )
    with sound.open("rb") as f:
        res = client.post("/api/extract-audio", files={"file": ("reunion.aac", f)})
    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/mp4"


def test_dtln_engine_is_available_and_keeps_the_length(tmp_path):
    import numpy as np

    from app import dtln

    assert dtln.available()
    src, dst = tmp_path / "in.f32", tmp_path / "out.f32"
    np.random.default_rng(0).normal(0, 0.05, 16000 * 2).astype(np.float32).tofile(src)  # 1 s, stéréo
    dtln.process(src, dst, channels=2)
    assert dst.stat().st_size == src.stat().st_size
    # Un bruit sans voix doit sortir nettement plus faible qu'il n'est entré.
    assert np.abs(np.fromfile(dst, np.float32)).mean() < np.abs(np.fromfile(src, np.float32)).mean() / 2


def test_online_level_is_hidden_and_refused_without_a_license(noisy_wav):
    assert client.get("/api/status").json()["online_denoise_available"] is False
    with noisy_wav.open("rb") as f:
        res = client.post("/api/denoise", files={"file": ("essai.wav", f)}, data={"strength": "online"})
    assert res.status_code == 503

