"""Transcription rapide avec Whisper, hébergé par Groq (offre gratuite, facultative).

Activée seulement si GROQ_API_KEY est renseignée. Whisper est un modèle spécialisé
dans la reconnaissance de la parole : il ne fait que transcrire. La traduction et
les notes restent confiées à Gemini ; si Gemini est indisponible (quota atteint),
un modèle de texte hébergé par Groq prend le relais.

La clé n'est lue que côté serveur et transmise dans l'en-tête `Authorization`.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import httpx

from .config import settings
from .gemini import LANGUAGES, NOTES_PROMPT, TRANSLATE_PROMPT, GeminiError

log = logging.getLogger("uvicorn.error")

# Whisper nomme les langues en toutes lettres : on revient aux codes de l'application.
_LANGUAGE_CODES = {"french": "fr", "english": "en", "arabic": "ar"}


async def transcribe_chunk(client: httpx.AsyncClient, chunk: Path, language: str) -> tuple[str, str, str]:
    """Renvoie (texte, langue détectée, modèle utilisé)."""
    data = {"model": settings.groq_model, "response_format": "verbose_json", "temperature": "0"}
    if language in ("fr", "en", "ar"):
        data["language"] = language
    try:
        res = await client.post(
            f"{settings.groq_api_base}/audio/transcriptions",
            headers={"Authorization": f"Bearer {settings.groq_api_key}"},
            data=data,
            files={"file": (chunk.name, chunk.read_bytes(), "audio/mpeg")},
            timeout=120,
        )
    except httpx.TimeoutException as exc:
        raise GeminiError("Le service de transcription met trop de temps à répondre.", "timeout") from exc
    except httpx.HTTPError as exc:
        raise GeminiError("Impossible de joindre le service de transcription.", "network") from exc

    if res.status_code == 200:
        log.info("Groq %s -> 200", settings.groq_model)
        body = res.json()
        found = str(body.get("language", "")).strip().lower()
        return str(body.get("text", "")).strip(), _LANGUAGE_CODES.get(found, found[:5]), settings.groq_model

    log.warning("Groq %s -> %s %s", settings.groq_model, res.status_code, res.text[:200].replace("\n", " "))
    if res.status_code == 429:
        retry = res.headers.get("retry-after", "")
        retry_after = int(float(retry)) if retry.replace(".", "", 1).isdigit() else None
        raise GeminiError("Le quota gratuit de transcription est atteint pour le moment.", "quota", retry_after)
    if res.status_code in (401, 403):
        raise GeminiError("La clé Groq est refusée. Vérifiez GROQ_API_KEY sur le serveur.", "invalid_key")
    raise GeminiError("Le service de transcription n'a pas pu traiter cet audio.", "gemini_error")


def _error(res: httpx.Response) -> GeminiError:
    if res.status_code == 429:
        retry = res.headers.get("retry-after", "")
        retry_after = int(float(retry)) if retry.replace(".", "", 1).isdigit() else None
        return GeminiError("Le quota gratuit est atteint pour le moment. Réessayez un peu plus tard.", "quota", retry_after)
    if res.status_code in (401, 403):
        return GeminiError("La clé Groq est refusée. Vérifiez GROQ_API_KEY sur le serveur.", "invalid_key")
    return GeminiError("Le service de secours n'a pas pu traiter ce texte.", "gemini_error")


def _read(raw: str) -> tuple[str, str]:
    """Lit la réponse JSON {language, text}, même entourée de balises de code."""
    raw = raw.strip()
    if raw.startswith("```"):
        raw = raw.strip("`").removeprefix("json").strip()
    try:
        parsed = json.loads(raw)
        return str(parsed.get("text", "")).strip(), str(parsed.get("language", "")).strip().lower()[:5]
    except (json.JSONDecodeError, AttributeError):
        return raw, ""


async def _chat(client: httpx.AsyncClient, system: str, user: str, temperature: float) -> tuple[str, str]:
    """Appelle un modèle de texte chez Groq, en essayant les modèles configurés tour à tour."""
    models = [m.strip() for m in settings.groq_text_model.split(",") if m.strip()]
    last: GeminiError | None = None
    for model in models:
        # Certains modèles refusent ces réglages : on réessaie alors sans eux.
        for tuned in (True, False):
            body = {
                "model": model,
                "temperature": temperature,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            }
            if tuned:
                body["response_format"] = {"type": "json_object"}
                body["max_completion_tokens"] = 8192  # assez pour un bloc de texte entier
                body["reasoning_effort"] = "low"  # traduire ou résumer ne demande pas de longue réflexion
            try:
                res = await client.post(
                    f"{settings.groq_api_base}/chat/completions",
                    headers={"Authorization": f"Bearer {settings.groq_api_key}"},
                    json=body,
                    timeout=120,
                )
            except httpx.HTTPError as exc:
                raise GeminiError("Impossible de joindre le service de secours.", "network") from exc
            if res.status_code == 200:
                log.info("Groq %s -> 200", model)
                return _read(str(res.json()["choices"][0]["message"].get("content") or ""))
            log.warning("Groq %s -> %s %s", model, res.status_code, res.text[:200].replace("\n", " "))
            last = _error(res)
            if res.status_code in (401, 403):
                raise last
            if res.status_code != 400:
                break  # modèle introuvable, quota, panne : on passe au modèle suivant
    raise last or GeminiError("Aucun modèle de texte Groq n'est configuré.", "gemini_error")


async def translate_chunk(client: httpx.AsyncClient, text: str, target: str) -> str:
    translated, _ = await _chat(
        client, TRANSLATE_PROMPT, f"Traduis ce texte en {LANGUAGES[target]} :\n\n{text}", 0
    )
    return translated


async def summarize(client: httpx.AsyncClient, text: str, language: str) -> tuple[str, str]:
    if language in LANGUAGES:
        wish = f"Rédige les notes en {LANGUAGES[language]}."
    else:
        wish = "Rédige les notes dans la langue principale de la transcription."
    notes, lang = await _chat(client, NOTES_PROMPT, f"{wish} Voici la transcription :\n\n{text}", 0.2)
    return notes, (language if language in LANGUAGES else lang)
