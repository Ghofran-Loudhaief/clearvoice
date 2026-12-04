"""Faux serveur Gemini, réservé aux tests automatiques (jamais utilisé par l'application).

Il permet de vérifier la chaîne complète (découpage, envoi, quotas, bascule de
modèle) sans clé ni réseau :  GEMINI_API_BASE=http://127.0.0.1:8765
"""
from __future__ import annotations

import asyncio
import base64
import json
import os

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

app = FastAPI()
calls: list[dict] = []


@app.get("/v1beta/models")
async def models(request: Request):
    if request.headers.get("x-goog-api-key") == "bad":
        return JSONResponse({"error": {"code": 400, "message": "API key not valid."}}, 400)
    gen = ["generateContent"]
    return {
        "models": [
            {"name": "models/gemini-2.5-flash-lite", "supportedGenerationMethods": gen},
            {"name": "models/gemini-9.9-flash", "supportedGenerationMethods": gen},
            {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": gen},
            {"name": "models/gemini-2.5-flash-preview-tts", "supportedGenerationMethods": gen},
            {"name": "models/gemini-2.5-pro", "supportedGenerationMethods": gen},
            {"name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent"]},
        ]
    }


@app.post("/v1beta/models/{model_call}")
async def generate(model_call: str, request: Request):
    model = model_call.split(":")[0]
    body = await request.json()
    await asyncio.sleep(float(os.getenv("FAKE_DELAY", "0")))  # pour observer la progression
    key = request.headers.get("x-goog-api-key")
    first = body["contents"][0]["parts"][0]
    if "inlineData" not in first:  # demande de traduction (texte seul)
        calls.append({"model": model, "prompt": first["text"][:60]})
        if key == "quota":
            return JSONResponse({"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded"}}, 429)
        if model == "gemini-9.9-flash":
            return JSONResponse({"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "limit: 0"}}, 429)
        text = json.dumps({"language": "xx", "text": "[trad] " + first["text"].split("\n\n", 1)[1]})
        return {"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}]}
    audio = base64.b64decode(first["inlineData"]["data"])
    calls.append({"model": model, "bytes": len(audio), "prompt": body["contents"][0]["parts"][1]["text"]})
    if key == "quota":
        return JSONResponse(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded",
                    "details": [{"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "3600s"}],
                }
            },
            429,
        )
    if model == "gemini-9.9-flash":  # modèle sans quota gratuit -> bascule attendue
        return JSONResponse({"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "limit: 0"}}, 429)
    text = json.dumps({"language": "en", "text": f"[test] segment {len(calls)} ({len(audio)} octets, {model})"})
    return {"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}]}


@app.get("/calls")
async def get_calls():
    return calls
