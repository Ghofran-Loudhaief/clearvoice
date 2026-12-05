"""API ClearVoice.

Aucun fichier n'est conservé : chaque requête travaille dans un dossier
temporaire supprimé dès la réponse envoyée.
"""
from __future__ import annotations

import asyncio
import json
import shutil
import tempfile
from functools import partial
from pathlib import Path

import httpx
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

from . import audio, groq
from .audio import AudioError
from .config import settings
from .gemini import GeminiError, split_text, transcriber

app = FastAPI(title="ClearVoice", docs_url=None, redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

VIDEO_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
ALLOWED_EXTENSIONS = {".wav", ".mp3", ".m4a", ".ogg", ".flac"} | VIDEO_EXTENSIONS
# Le navigateur peut envoyer seulement le son de la vidéo (.aac), bien plus léger.
EXTRACT_EXTENSIONS = VIDEO_EXTENSIONS | {".aac"}


@app.exception_handler(AudioError)
async def audio_error_handler(_, exc: AudioError):
    return JSONResponse(status_code=422, content={"detail": str(exc)})


def _cleanup(path: Path) -> None:
    shutil.rmtree(path, ignore_errors=True)


async def _save_upload(file: UploadFile, workdir: Path, video: bool = False) -> Path:
    """Enregistre le fichier reçu dans le dossier temporaire, avec contrôle de type et de taille."""
    ext = Path(file.filename or "").suffix.lower()
    if ext not in (EXTRACT_EXTENSIONS if video else ALLOWED_EXTENSIONS):
        raise HTTPException(
            415,
            "Format non pris en charge. Utilisez une vidéo MP4, MOV, MKV ou WEBM."
            if video
            else "Format non pris en charge. Utilisez un fichier WAV, MP3 ou M4A.",
        )
    max_mb = settings.max_video_mb if video else settings.max_upload_mb
    limit = max_mb * 1024 * 1024
    dest = workdir / f"source{ext}"
    size = 0
    with dest.open("wb") as out:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > limit:
                raise HTTPException(
                    413, f"Ce fichier dépasse la taille maximale de {max_mb} Mo."
                )
            out.write(chunk)
    if size == 0:
        raise HTTPException(422, "Ce fichier est vide.")
    return dest


@app.get("/api/status")
async def status():
    return {
        "ready": settings.ffmpeg_available,
        "transcription_available": settings.gemini_configured or settings.groq_configured,
        "transcription_provider": "groq" if settings.groq_configured else "gemini",
        "online_denoise_available": settings.lalal_configured,
        "max_upload_mb": settings.max_upload_mb,
        "max_video_mb": settings.max_video_mb,
        "max_duration_minutes": settings.max_duration_minutes,
    }


@app.post("/api/denoise")
async def denoise(
    file: UploadFile = File(...), strength: str = Form("balanced"), format: str = Form("wav")
):
    """Nettoie l'audio et renvoie un fichier WAV ou FLAC. L'original n'est pas modifié.

    Tout se fait en local, sauf le niveau « online », choisi explicitement par l'utilisateur.
    """
    if strength == audio.ONLINE:
        if not settings.lalal_configured:
            raise HTTPException(503, "Le niveau Maximum n'est pas configuré sur ce serveur.")
    elif strength not in audio.STRENGTHS:
        raise HTTPException(422, "Niveau de nettoyage inconnu.")
    workdir = Path(tempfile.mkdtemp(prefix="clearvoice_"))
    try:
        src = await _save_upload(file, workdir)
        # FLAC : même son, sans perte, mais bien plus léger à renvoyer que le WAV.
        dst = workdir / ("clean.flac" if format == "flac" else "clean.wav")
        info = await audio.run_blocking(audio.denoise, src, dst, strength)
    except BaseException:
        _cleanup(workdir)
        raise
    return FileResponse(
        dst,
        media_type="audio/flac" if dst.suffix == ".flac" else "audio/wav",
        headers={
            "X-Audio-Duration": f"{info.duration:.3f}",
            # « local » : le service en ligne a échoué, le nettoyage a été fait sur ce serveur.
            "X-Denoise-Engine": "local" if strength != audio.ONLINE or info.fallback_reason else "online",
        },
        background=BackgroundTask(_cleanup, workdir),
    )


@app.post("/api/convert")
async def convert(file: UploadFile = File(...), format: str = Form("mp3")):
    """Convertit un audio en MP3 (téléchargement léger) ou en WAV (sans perte)."""
    workdir = Path(tempfile.mkdtemp(prefix="clearvoice_"))
    try:
        src = await _save_upload(file, workdir)
        wav = format == "wav"
        dst = workdir / ("audio.wav" if wav else "audio.mp3")
        await audio.run_blocking(audio.to_wav if wav else audio.to_mp3, src, dst)
    except BaseException:
        _cleanup(workdir)
        raise
    return FileResponse(
        dst, media_type="audio/wav" if wav else "audio/mpeg", background=BackgroundTask(_cleanup, workdir)
    )


@app.post("/api/extract-audio")
async def extract_audio(file: UploadFile = File(...)):
    """Extrait le son d'une vidéo (réunion enregistrée, par exemple). La vidéo n'est pas conservée."""
    workdir = Path(tempfile.mkdtemp(prefix="clearvoice_"))
    try:
        src = await _save_upload(file, workdir, video=True)
        try:
            dst, info, media_type = await audio.run_blocking(audio.extract_audio, src, workdir)
            src.unlink(missing_ok=True)  # la vidéo n'est plus utile : on libère la place tout de suite
        except AudioError as exc:
            if "audio lisible" in str(exc):
                raise AudioError("Cette vidéo ne contient pas de son exploitable.") from exc
            raise
    except BaseException:
        _cleanup(workdir)
        raise
    return FileResponse(
        dst,
        media_type=media_type,
        headers={"X-Audio-Duration": f"{info.duration:.3f}"},
        background=BackgroundTask(_cleanup, workdir),
    )


async def _in_parallel(jobs: dict, results: list):
    """Exécute les appels Gemini à plusieurs en même temps (settings.gemini_parallel).

    Chaque résultat est rangé à sa place dans `results` : l'ordre du texte est conservé.
    Rend la main après chaque appel terminé, pour faire avancer la progression.
    """
    gate = asyncio.Semaphore(settings.gemini_parallel)

    async def run(index: int, job) -> None:
        async with gate:
            results[index] = await job()

    tasks = [asyncio.create_task(run(i, job)) for i, job in jobs.items()]
    try:
        for finished in asyncio.as_completed(tasks):
            await finished
            yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def _transcribe_chunk(client: httpx.AsyncClient, chunk: Path, language: str):
    """Whisper (Groq) si une clé est fournie, sinon Gemini ; Gemini sert aussi de secours."""
    if settings.groq_configured:
        try:
            return await groq.transcribe_chunk(client, chunk, language)
        except GeminiError:
            if not settings.gemini_configured:
                raise
    return await transcriber.transcribe_chunk(client, chunk, language)


async def _translate_chunk(client: httpx.AsyncClient, text: str, target: str) -> str:
    """Gemini d'abord ; s'il est indisponible (quota…), le modèle de texte de Groq prend le relais."""
    if settings.gemini_configured:
        try:
            return await transcriber.translate_chunk(client, text, target)
        except GeminiError:
            if not settings.groq_configured:
                raise
    return await groq.translate_chunk(client, text, target)


async def _summarize(client: httpx.AsyncClient, text: str, language: str) -> tuple[str, str]:
    if settings.gemini_configured:
        try:
            return await transcriber.summarize(client, text, language)
        except GeminiError:
            if not settings.groq_configured:
                raise
    return await groq.summarize(client, text, language)


@app.post("/api/transcribe")
async def transcribe(file: UploadFile = File(...), language: str = Form("auto")):
    """Transcrit l'audio avec Gemini. Appelé uniquement sur action explicite de l'utilisateur.

    Réponse en flux NDJSON : lignes `progress`, puis une ligne `result` ou `error`.
    """
    if not (settings.gemini_configured or settings.groq_configured):
        raise HTTPException(
            503,
            "La transcription n'est pas encore configurée : ajoutez GEMINI_API_KEY "
            "dans le fichier backend/.env puis redémarrez le serveur.",
        )
    if language not in ("auto", "fr", "en", "ar"):
        raise HTTPException(422, "Langue inconnue.")

    workdir = Path(tempfile.mkdtemp(prefix="clearvoice_"))
    try:
        src = await _save_upload(file, workdir)
        _, chunks = await audio.run_blocking(audio.prepare_for_transcription, src, workdir)
        src.unlink(missing_ok=True)
    except BaseException:
        _cleanup(workdir)
        raise

    async def stream():
        def line(payload: dict) -> bytes:
            return (json.dumps(payload, ensure_ascii=False) + "\n").encode()

        results: list[tuple[str, str, str] | None] = [None] * len(chunks)
        detected = language if language != "auto" else ""

        def text_so_far() -> str:
            # Seulement le début continu : on ne recolle jamais deux passages non voisins.
            texts = []
            for item in results:
                if item is None:
                    break
                if item[0]:
                    texts.append(item[0])
            return "\n\n".join(texts)

        try:
            yield line({"type": "progress", "done": 0, "total": len(chunks)})
            async with httpx.AsyncClient() as client:
                done = 0
                if language == "auto" and chunks:
                    # Le premier segment sert à identifier la langue, conservée pour les suivants.
                    results[0] = await _transcribe_chunk(client, chunks[0], "auto")
                    detected = results[0][1]
                    done = 1
                    yield line({"type": "progress", "done": done, "total": len(chunks)})
                lang = detected if detected in ("fr", "en", "ar") else "auto"
                jobs = {
                    i: partial(_transcribe_chunk, client, chunks[i], lang)
                    for i in range(done, len(chunks))
                }
                # Les segments restants sont envoyés à plusieurs en même temps.
                async for _ in _in_parallel(jobs, results):
                    done += 1
                    yield line({"type": "progress", "done": done, "total": len(chunks)})
            yield line({"type": "result", "text": text_so_far(), "language": detected})
        except GeminiError as exc:
            yield line(
                {
                    "type": "error",
                    "code": exc.code,
                    "detail": exc.message,
                    "retry_after": exc.retry_after,
                    # On ne perd pas ce qui a déjà été transcrit avant l'erreur.
                    "partial_text": text_so_far(),
                    "language": detected,
                }
            )
        except Exception:
            yield line({"type": "error", "code": "internal", "detail": "Une erreur inattendue est survenue."})
        finally:
            _cleanup(workdir)

    return StreamingResponse(stream(), media_type="application/x-ndjson")


MAX_TRANSLATE_CHARS = 200_000


class TranslateRequest(BaseModel):
    text: str
    target: str


@app.post("/api/translate")
async def translate(req: TranslateRequest):
    """Traduit une transcription avec Gemini. Appelé uniquement sur action de l'utilisateur."""
    if not (settings.gemini_configured or settings.groq_configured):
        raise HTTPException(
            503,
            "La traduction n'est pas encore configurée : ajoutez GEMINI_API_KEY "
            "dans le fichier backend/.env puis redémarrez le serveur.",
        )
    if req.target not in ("fr", "en", "ar"):
        raise HTTPException(422, "Langue inconnue.")
    text = req.text.strip()
    if not text:
        raise HTTPException(422, "Il n'y a pas de texte à traduire.")
    if len(text) > MAX_TRANSLATE_CHARS:
        raise HTTPException(413, "Ce texte est trop long pour être traduit en une fois.")

    blocks = split_text(text)

    async def stream():
        def line(payload: dict) -> bytes:
            return (json.dumps(payload, ensure_ascii=False) + "\n").encode()

        results: list[str | None] = [None] * len(blocks)

        def text_so_far() -> str:
            parts = []
            for item in results:
                if item is None:
                    break
                if item:
                    parts.append(item)
            return "\n\n".join(parts)

        try:
            yield line({"type": "progress", "done": 0, "total": len(blocks)})
            async with httpx.AsyncClient() as client:
                jobs = {
                    i: partial(_translate_chunk, client, block, req.target)
                    for i, block in enumerate(blocks)
                }
                done = 0
                async for _ in _in_parallel(jobs, results):
                    done += 1
                    yield line({"type": "progress", "done": done, "total": len(blocks)})
            yield line({"type": "result", "text": text_so_far(), "language": req.target})
        except GeminiError as exc:
            yield line(
                {
                    "type": "error",
                    "code": exc.code,
                    "detail": exc.message,
                    "retry_after": exc.retry_after,
                    "partial_text": text_so_far(),
                    "language": req.target,
                }
            )
        except Exception:
            yield line({"type": "error", "code": "internal", "detail": "Une erreur inattendue est survenue."})

    return StreamingResponse(stream(), media_type="application/x-ndjson")


MAX_NOTES_CHARS = 400_000


class NotesRequest(BaseModel):
    text: str
    language: str = "auto"


@app.post("/api/summarize")
async def summarize(req: NotesRequest):
    """Rédige des notes de réunion à partir d'une transcription. Sur action de l'utilisateur uniquement."""
    if not (settings.gemini_configured or settings.groq_configured):
        raise HTTPException(
            503,
            "Les notes ne sont pas encore configurées : ajoutez GEMINI_API_KEY "
            "dans le fichier backend/.env puis redémarrez le serveur.",
        )
    if req.language not in ("auto", "fr", "en", "ar"):
        raise HTTPException(422, "Langue inconnue.")
    text = req.text.strip()
    if len(text) < 40:
        raise HTTPException(422, "Le texte est trop court pour en tirer des notes.")
    if len(text) > MAX_NOTES_CHARS:
        raise HTTPException(413, "Ce texte est trop long pour être résumé en une fois.")
    try:
        async with httpx.AsyncClient() as client:
            notes, language = await _summarize(client, text, req.language)
    except GeminiError as exc:
        status = {"quota": 429, "invalid_key": 401}.get(exc.code, 502)
        raise HTTPException(status, exc.message) from exc
    return {"text": notes, "language": language}


class PdfRequest(BaseModel):
    title: str
    text: str
    heading: str = "Notes de réunion"


@app.post("/api/export-pdf")
async def export_pdf(req: PdfRequest):
    """Met en page un texte (notes de réunion) en PDF. Tout est fait en local."""
    text = req.text.strip()
    if not text:
        raise HTTPException(422, "Il n'y a pas de texte à exporter.")
    if len(text) > MAX_NOTES_CHARS:
        raise HTTPException(413, "Ce texte est trop long pour être exporté en PDF.")
    from .pdf import notes_pdf  # import tardif : le reste de l'application marche sans ce module

    try:
        data = await audio.run_blocking(
            notes_pdf, req.title.strip()[:200] or "ClearVoice", req.heading.strip()[:80], text
        )
    except Exception as exc:
        raise HTTPException(500, "La création du PDF a échoué.") from exc
    return Response(data, media_type="application/pdf")


# En production, le backend sert aussi l'interface compilée (frontend/dist).
if settings.frontend_dist.is_dir():
    assets = settings.frontend_dist / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str):
        candidate = (settings.frontend_dist / path).resolve()
        if path and candidate.is_file() and settings.frontend_dist.resolve() in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(settings.frontend_dist / "index.html")
