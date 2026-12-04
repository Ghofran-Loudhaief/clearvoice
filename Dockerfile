# Image unique : l'interface compilée et le serveur ClearVoice.
# Convient aux hébergeurs qui acceptent Docker (Hugging Face Spaces, Render…).

# --- Étape 1 : compilation de l'interface ---
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- Étape 2 : serveur Python + FFmpeg ---
FROM python:3.12-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Utilisateur non privilégié (exigé par Hugging Face Spaces)
RUN useradd -m -u 1000 user
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/ backend/
COPY --from=web /web/dist frontend/dist

USER user
WORKDIR /app/backend
ENV PORT=7860
EXPOSE 7860
# La clé GEMINI_API_KEY n'est PAS dans l'image : elle se règle comme « secret » chez l'hébergeur.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
