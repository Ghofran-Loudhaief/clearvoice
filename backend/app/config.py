"""Configuration lue depuis l'environnement (fichier backend/.env)."""
from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "") or default)
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str = field(default_factory=lambda: os.getenv("GEMINI_API_KEY", "").strip())
    gemini_model: str = field(default_factory=lambda: (os.getenv("GEMINI_MODEL", "") or "auto").strip())
    gemini_api_base: str = field(
        default_factory=lambda: (
            os.getenv("GEMINI_API_BASE", "") or "https://generativelanguage.googleapis.com"
        ).rstrip("/")
    )
    # Facultatif : transcription rapide avec Whisper chez Groq (offre gratuite).
    groq_api_key: str = field(default_factory=lambda: os.getenv("GROQ_API_KEY", "").strip())
    groq_model: str = field(
        default_factory=lambda: (os.getenv("GROQ_MODEL", "") or "whisper-large-v3-turbo").strip()
    )
    # Modèles de texte de secours (traduction, notes), essayés dans l'ordre quand Gemini est indisponible.
    groq_text_model: str = field(
        default_factory=lambda: (os.getenv("GROQ_TEXT_MODEL", "") or "openai/gpt-oss-120b,openai/gpt-oss-20b").strip()
    )
    groq_api_base: str = field(
        default_factory=lambda: (os.getenv("GROQ_API_BASE", "") or "https://api.groq.com/openai/v1").rstrip("/")
    )
    # Facultatif et payant : nettoyage « Maximum » par le service en ligne LALAL.AI.
    lalal_license_key: str = field(default_factory=lambda: os.getenv("LALAL_LICENSE_KEY", "").strip())
    lalal_splitter: str = field(default_factory=lambda: (os.getenv("LALAL_SPLITTER", "") or "auto").strip())
    lalal_noise_level: int = field(default_factory=lambda: max(0, min(_int("LALAL_NOISE_LEVEL", 1), 2)))
    lalal_api_base: str = field(
        default_factory=lambda: (os.getenv("LALAL_API_BASE", "") or "https://www.lalal.ai/api/v1").rstrip("/")
    )
    # Nombre d'appels Gemini envoyés en même temps (segments audio, blocs de texte).
    gemini_parallel: int = field(default_factory=lambda: max(1, min(_int("GEMINI_PARALLEL", 3), 8)))
    max_upload_mb: int = field(default_factory=lambda: _int("MAX_UPLOAD_MB", 200))
    max_video_mb: int = field(default_factory=lambda: _int("MAX_VIDEO_UPLOAD_MB", 2000))
    max_duration_minutes: int = field(default_factory=lambda: _int("MAX_DURATION_MINUTES", 90))
    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            o.strip()
            for o in (
                os.getenv("CORS_ORIGINS", "") or "http://localhost:5173,http://127.0.0.1:5173"
            ).split(",")
            if o.strip()
        )
    )
    ffmpeg: str = field(default_factory=lambda: os.getenv("FFMPEG_PATH", "") or "ffmpeg")
    ffprobe: str = field(default_factory=lambda: os.getenv("FFPROBE_PATH", "") or "ffprobe")
    models_dir: Path = BACKEND_DIR / "models"
    frontend_dist: Path = BACKEND_DIR.parent / "frontend" / "dist"

    @property
    def gemini_configured(self) -> bool:
        return bool(self.gemini_api_key)

    @property
    def groq_configured(self) -> bool:
        return bool(self.groq_api_key)

    @property
    def lalal_configured(self) -> bool:
        return bool(self.lalal_license_key)

    @property
    def ffmpeg_available(self) -> bool:
        return bool(shutil.which(self.ffmpeg)) and bool(shutil.which(self.ffprobe))


settings = Settings()
