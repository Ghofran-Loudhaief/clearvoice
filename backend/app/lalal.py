"""Nettoyage de la voix par le service en ligne LALAL.AI (facultatif, payant).

Utilisé uniquement si LALAL_LICENSE_KEY est réglée sur le serveur ET si l'utilisateur
choisit lui-même le niveau « Maximum » : l'audio quitte alors le serveur. Les appels
suivent les exemples officiels (https://github.com/OmniSaleGmbH/lalalai, API v1) :

    envoi du fichier -> lancement du nettoyage -> attente -> téléchargement -> suppression

Le fichier et le résultat sont supprimés chez LALAL.AI dès que le résultat est récupéré.
"""
from __future__ import annotations

import logging
import time
from pathlib import Path
from urllib.parse import quote

import httpx

from .config import settings

log = logging.getLogger("clearvoice.lalal")

POLL_SECONDS = 3
MAX_WAIT_SECONDS = 20 * 60


class LalalError(Exception):
    """Erreur présentable à l'utilisateur."""


def _headers() -> dict[str, str]:
    return {"X-License-Key": settings.lalal_license_key}


def _fail(step: str, res: httpx.Response) -> LalalError:
    log.warning("LALAL.AI %s -> %s %s", step, res.status_code, res.text[:300])
    if res.status_code in (401, 403):
        return LalalError("La licence LALAL.AI est refusée. Vérifiez LALAL_LICENSE_KEY sur le serveur.")
    if res.status_code in (402, 429):
        return LalalError("Le crédit LALAL.AI est épuisé ou la limite est atteinte. Choisissez un autre niveau.")
    return LalalError("Le service LALAL.AI n'a pas pu traiter ce fichier. Choisissez un autre niveau.")


def _voice_track(result: dict) -> str:
    """Adresse de la piste « voix » parmi les pistes renvoyées (voix d'un côté, bruit de l'autre)."""
    tracks = [t for t in result.get("tracks", []) if t.get("url")]
    if not tracks:
        raise LalalError("Le service LALAL.AI n'a renvoyé aucun résultat.")
    for wanted in ("stem", "voice", "vocal"):
        for track in tracks:
            if wanted in str(track.get("label", "")).lower() or wanted in str(track.get("type", "")).lower():
                return track["url"]
    return tracks[0]["url"]


def clean_voice(src: Path, dst: Path) -> None:
    """Envoie `src` à LALAL.AI et enregistre la voix nettoyée dans `dst`."""
    base = settings.lalal_api_base
    source_id = None
    try:
        with httpx.Client(timeout=120) as client:
            name = quote(src.name)
            with src.open("rb") as body:
                res = client.post(
                    f"{base}/upload/",
                    content=body,
                    headers={**_headers(), "Content-Disposition": f"attachment; filename*=utf-8''{name}"},
                    timeout=600,
                )
            if res.status_code != 200:
                raise _fail("upload", res)
            source_id = res.json()["id"]

            presets = {
                "stem": "voice",
                "noise_cancelling_level": settings.lalal_noise_level,
                "splitter": settings.lalal_splitter,
            }
            res = client.post(
                f"{base}/split/voice_clean/",
                json={"source_id": source_id, "presets": presets},
                headers=_headers(),
            )
            if res.status_code != 200:
                raise _fail("voice_clean", res)
            task_id = res.json()["task_id"]

            deadline = time.monotonic() + MAX_WAIT_SECONDS
            while True:
                res = client.post(f"{base}/check/", json={"task_ids": [task_id]}, headers=_headers())
                if res.status_code != 200:
                    raise _fail("check", res)
                task = res.json().get("result", {}).get(task_id) or {}
                status = task.get("status")
                if status == "success":
                    break
                if status != "progress":
                    log.warning("LALAL.AI check -> statut %s %s", status, str(task)[:300])
                    raise LalalError("Le service LALAL.AI n'a pas pu traiter ce fichier. Choisissez un autre niveau.")
                if time.monotonic() > deadline:
                    raise LalalError("Le service LALAL.AI met trop de temps à répondre. Réessayez plus tard.")
                time.sleep(POLL_SECONDS)

            with client.stream("GET", _voice_track(task.get("result") or {}), headers=_headers(), timeout=600) as down:
                if down.status_code != 200:
                    raise _fail("download", down)
                with dst.open("wb") as out:
                    for chunk in down.iter_bytes(64 * 1024):
                        out.write(chunk)
            log.info("LALAL.AI voice_clean -> 200")
    except httpx.HTTPError as exc:
        log.warning("LALAL.AI injoignable : %s", exc)
        raise LalalError("Impossible de joindre le service LALAL.AI. Réessayez ou choisissez un autre niveau.") from exc
    except (KeyError, ValueError) as exc:
        log.warning("LALAL.AI réponse inattendue : %r", exc)
        raise LalalError("Le service LALAL.AI a renvoyé une réponse inattendue. Choisissez un autre niveau.") from exc
    finally:
        if source_id:
            _delete(source_id)


def _delete(source_id: str) -> None:
    """Efface chez LALAL.AI le fichier envoyé et ses résultats."""
    try:
        res = httpx.post(
            f"{settings.lalal_api_base}/delete/", json={"source_id": source_id}, headers=_headers(), timeout=30
        )
        if res.status_code != 200:
            log.warning("LALAL.AI delete -> %s", res.status_code)
    except httpx.HTTPError as exc:
        log.warning("LALAL.AI delete impossible : %s", exc)
