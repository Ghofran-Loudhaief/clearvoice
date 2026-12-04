---
title: ClearVoice
emoji: 🎙️
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# ClearVoice

**Votre voix, plus claire.** — Supprimez les bruits de fond d'un enregistrement,
comparez avant / après, téléchargez l'audio nettoyé puis obtenez sa transcription.

Fonctions : import audio (WAV, MP3, M4A) ou **vidéo de réunion** (MP4, MOV, MKV, WEBM — seul le son est
conservé), enregistrement au micro, nettoyage, transcription, **traduction** et **notes de réunion**.

- **Frontend** : React, TypeScript, Vite, Tailwind CSS, icônes Lucide
- **Backend** : Python, FastAPI, FFmpeg
- **Débruitage** : RNNoise, exécuté **en local** (gratuit, sans Internet)
- **Transcription** : Google Gemini API, **offre gratuite** uniquement

> Gemini ne sait pas renvoyer un fichier audio débruité : ClearVoice ne l'utilise
> donc **que** pour la transcription. Le nettoyage est un vrai traitement audio
> réalisé sur votre machine.

## Prérequis (tous gratuits)

| Outil | Version | Vérifier |
|---|---|---|
| Python | 3.10 ou plus | `python --version` |
| Node.js | 20 ou plus | `node --version` |
| FFmpeg | 5 ou plus | `ffmpeg -version` |

FFmpeg : `winget install Gyan.FFmpeg` (Windows), `brew install ffmpeg` (macOS),
`sudo apt install ffmpeg` (Linux).

## Installation

### 1. Backend

```bash
cd backend
python -m venv .venv
# Windows : .venv\Scripts\activate      macOS / Linux : source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # Windows : copy .env.example .env
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Ouvrez <http://localhost:5173>. Le nettoyage fonctionne immédiatement, sans clé.

### 3. Activer la transcription (clé Gemini gratuite)

1. Allez sur <https://aistudio.google.com/apikey> et créez une clé.
   **N'activez pas la facturation** sur le projet Google : l'offre gratuite suffit.
2. Collez-la dans `backend/.env` : `GEMINI_API_KEY=votre_clé`
3. Redémarrez le backend.

La clé reste sur le serveur : elle n'est jamais envoyée au navigateur ni présente
dans le code React.

#### Modèle utilisé et quotas

Les modèles et quotas de l'offre gratuite changent régulièrement. Plutôt que de
figer un nom de modèle, ClearVoice (`GEMINI_MODEL=auto`) :

1. demande à l'API la liste des modèles réellement accessibles **avec votre clé** ;
2. retient les modèles Flash généralistes, du plus récent au plus ancien ;
3. bascule automatiquement sur le suivant si un modèle n'a pas (ou plus) de quota gratuit.

Si tous les quotas sont épuisés, l'application l'indique clairement et aucune
dépense n'est possible tant que la facturation n'est pas activée côté Google.
Quotas à jour : <https://ai.google.dev/gemini-api/docs/rate-limits>.
Pour imposer un modèle : `GEMINI_MODEL=gemini-2.5-flash,gemini-2.5-flash-lite`.

## Mode production (un seul serveur)

```bash
cd frontend && npm run build
cd ../backend && uvicorn app.main:app --port 8000
```

Le backend sert alors l'interface sur <http://localhost:8000>.
Pour enregistrer au micro depuis un autre appareil, le site doit être servi en HTTPS
(exigence des navigateurs ; `localhost` est exempté).

## Mise en ligne gratuite (Docker)

Le `Dockerfile` à la racine construit une image unique (interface + serveur + FFmpeg).
Sur Hugging Face Spaces : créez un Space de type **Docker**, déposez-y tous les fichiers du
projet, puis ajoutez `GEMINI_API_KEY` dans *Settings → Variables and secrets* (en **Secret**).
L'en-tête au début de ce README sert à configurer le Space. Ne déposez jamais le fichier `.env`.

## Tests et CI/CD (GitHub Actions)

```bash
cd backend
pip install -r requirements.txt -r requirements-dev.txt
python -m pytest
```

Le fichier `.github/workflows/ci-cd.yml` lance à chaque envoi de code : la compilation de
l'interface, les tests du serveur, puis la construction de l'image Docker. Sur la branche
`main`, si tout réussit et que la variable `HF_SPACE` et le secret `HF_TOKEN` sont définis
dans le dépôt GitHub, le code est envoyé au Space Hugging Face, qui se reconstruit tout seul.
Pour Render, définissez à la place le secret `RENDER_DEPLOY_HOOK` (adresse du « Deploy Hook » du service).

## Confidentialité

- L'original n'est jamais modifié ; il reste téléchargeable.
- Le serveur ne conserve rien : chaque traitement se fait dans un dossier
  temporaire supprimé dès la réponse envoyée.
- L'historique (audios, transcriptions) est stocké dans le navigateur de
  l'utilisateur (IndexedDB), sur son appareil uniquement.
- Aucun envoi automatique à Google : l'audio n'est transmis à Gemini que lorsque
  l'utilisateur clique sur « Transcrire ». Avec l'offre gratuite, Google peut
  utiliser les contenus envoyés pour améliorer ses services.

## Structure

```
backend/
  app/main.py      API (nettoyage, conversion MP3, transcription)
  app/audio.py     FFmpeg + RNNoise, découpage pour la transcription
  app/gemini.py    Client Gemini (choix du modèle, quotas, erreurs)
  app/config.py    Lecture de .env
  models/          Modèle RNNoise
  tests/           Faux serveur Gemini pour les tests automatiques
frontend/
  src/pages/       Accueil, Import/Enregistrement, Nettoyage, Transcription, Historique
  src/components/  Lecteur, comparateur avant/après, enregistreur, interface
  src/lib/         API, stockage local, micro (WebRTC + Web Audio API)
```

## Limites par défaut (modifiables dans `.env`)

- Taille maximale : 200 Mo pour un audio, 2000 Mo pour une vidéo (`MAX_VIDEO_UPLOAD_MB`) — Durée maximale : 90 minutes
  (`MAX_DURATION_MINUTES`, à augmenter pour les longues réunions)
- Les audios longs sont découpés en parties d'environ 5 minutes (aux pauses)
  pour une transcription plus fidèle.
