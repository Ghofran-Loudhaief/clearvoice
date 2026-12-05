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


@app.post("/openai/v1/audio/transcriptions")
async def whisper(request: Request):
    """Faux Whisper (Groq), pour tester la transcription rapide."""
    form = await request.form()
    await asyncio.sleep(float(os.getenv("FAKE_DELAY", "0")))
    if request.headers.get("authorization") == "Bearer quota":
        return JSONResponse({"error": {"message": "Rate limit reached"}}, 429, headers={"retry-after": "30"})
    audio = await form["file"].read()
    calls.append({"model": form["model"], "bytes": len(audio), "language": form.get("language")})
    return {"text": f"[whisper] segment {len(calls)} ({len(audio)} octets)", "language": "french"}


@app.post("/openai/v1/chat/completions")
async def chat(request: Request):
    """Faux modèle de texte (Groq), secours de la traduction et des notes."""
    body = await request.json()
    if body["model"] == "introuvable":
        return JSONResponse({"error": {"message": "model not found"}}, 404)
    if body["model"] == "sans-json" and "response_format" in body:
        return JSONResponse({"error": {"message": "json mode not supported"}}, 400)
    calls.append({"model": body["model"], "prompt": body["messages"][1]["content"][:60]})
    text = json.dumps({"language": "xx", "text": "[groq] " + body["messages"][1]["content"].split("\n\n", 1)[1]})
    return {"choices": [{"message": {"role": "assistant", "content": text}}]}


@app.get("/calls")
async def get_calls():
    return calls


# --- Faux service LALAL.AI (API v1) : renvoie le fichier reçu, tel quel -------------------

lalal_files: dict[str, bytes] = {}
lalal_checks: dict[str, int] = {}


@app.post("/lalal/upload/")
async def lalal_upload(request: Request):
    if request.headers.get("x-license-key") == "bad":
        return JSONResponse({"detail": "Invalid license"}, 401)
    assert "filename" in request.headers.get("content-disposition", "")
    lalal_files["src1"] = await request.body()
    return {"id": "src1"}


@app.post("/lalal/split/voice_clean/")
async def lalal_split(request: Request):
    body = await request.json()
    assert body["presets"]["stem"] == "voice" and body["source_id"] in lalal_files
    lalal_checks["task1"] = 0
    return {"task_id": "task1"}


@app.post("/lalal/check/")
async def lalal_check(request: Request):
    task_id = (await request.json())["task_ids"][0]
    lalal_checks[task_id] += 1
    if lalal_checks[task_id] < 2:
        return {"result": {task_id: {"status": "progress", "progress": 40}}}
    base = str(request.base_url).rstrip("/")
    tracks = [
        {"label": "back_track", "url": f"{base}/lalal/download/none"},
        {"label": "stem_track", "url": f"{base}/lalal/download/src1"},
    ]
    return {"result": {task_id: {"status": "success", "result": {"tracks": tracks}}}}


@app.get("/lalal/download/{name}")
async def lalal_download(name: str, request: Request):
    from fastapi.responses import Response

    assert request.headers.get("x-license-key")
    return Response(lalal_files.get(name, b""), media_type="audio/wav")


@app.post("/lalal/delete/")
async def lalal_delete(request: Request):
    lalal_files.pop((await request.json())["source_id"], None)
    calls.append({"lalal_deleted": True, "left": len(lalal_files)})
    return {"ok": True}

