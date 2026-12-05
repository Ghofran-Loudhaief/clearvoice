// Client de l'API ClearVoice. Aucune clé n'est manipulée ici : tout passe par le backend.

// 'online' : niveau « Maximum », traité par le service en ligne LALAL.AI (si le serveur a une licence).
export type Strength = 'light' | 'balanced' | 'strong' | 'online'
export type Language = 'auto' | 'fr' | 'en' | 'ar'

export interface ServerStatus {
  ready: boolean
  transcription_available: boolean
  transcription_provider?: 'gemini' | 'groq'
  online_denoise_available?: boolean
  max_upload_mb: number
  max_video_mb: number
  max_duration_minutes: number
}

export class ApiError extends Error {
  code: string
  partialText?: string
  language?: string
  constructor(message: string, code = 'error', partialText?: string, language?: string) {
    super(message)
    this.code = code
    this.partialText = partialText
    this.language = language
  }
}

const OFFLINE = 'Le serveur ClearVoice ne répond pas. Vérifiez qu’il est bien démarré.'

async function request(path: string, init?: RequestInit): Promise<Response> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError(OFFLINE, 'offline')
  }
  if (!res.ok) {
    let detail = ''
    try {
      const body = await res.json()
      if (typeof body.detail === 'string') detail = body.detail
    } catch {
      /* réponse non JSON */
    }
    if (!detail && res.status >= 502) throw new ApiError(OFFLINE, 'offline')
    throw new ApiError(detail || 'Une erreur est survenue. Réessayez.', String(res.status))
  }
  return res
}

function form(blob: Blob, filename: string, fields: Record<string, string> = {}): FormData {
  const data = new FormData()
  data.append('file', blob, filename)
  for (const [key, value] of Object.entries(fields)) data.append(key, value)
  return data
}

export async function getStatus(): Promise<ServerStatus> {
  return (await request('/api/status')).json()
}

/** Nom de fichier à donner à l'audio nettoyé quand on le renvoie au serveur. */
export function cleanedFileName(blob: Blob): string {
  return blob.type === 'audio/flac' ? 'audio.flac' : 'audio.wav'
}

export async function denoise(
  blob: Blob,
  filename: string,
  strength: Strength,
  signal?: AbortSignal,
): Promise<{ cleaned: Blob; fellBack: boolean }> {
  // FLAC : même son que le WAV, sans perte, mais bien plus léger, donc reçu plus vite.
  const res = await request('/api/denoise', {
    method: 'POST',
    body: form(blob, filename, { strength, format: 'flac' }),
    signal,
  })
  const type = res.headers.get('content-type')?.includes('flac') ? 'audio/flac' : 'audio/wav'
  // Le service en ligne a échoué : le serveur a nettoyé lui-même, avec son meilleur niveau.
  const fellBack = strength === 'online' && res.headers.get('x-denoise-engine') === 'local'
  return { cleaned: new Blob([await res.arrayBuffer()], { type }), fellBack }
}

export async function convertToMp3(blob: Blob, filename: string): Promise<Blob> {
  const res = await request('/api/convert', { method: 'POST', body: form(blob, filename) })
  return new Blob([await res.arrayBuffer()], { type: 'audio/mpeg' })
}

export async function convertToWav(blob: Blob, filename: string): Promise<Blob> {
  const res = await request('/api/convert', { method: 'POST', body: form(blob, filename, { format: 'wav' }) })
  return new Blob([await res.arrayBuffer()], { type: 'audio/wav' })
}

/** Extrait le son d'une vidéo. La vidéo elle-même n'est pas conservée. */
export function extractAudio(
  file: Blob,
  fileName: string,
  onUpload: (percent: number) => void,
): Promise<{ audio: Blob; extension: string }> {
  // XMLHttpRequest plutôt que fetch : il indique l'avancement de l'envoi,
  // indispensable pour une vidéo de plusieurs centaines de Mo.
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/extract-audio')
    xhr.responseType = 'blob'
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onUpload(Math.round((event.loaded / event.total) * 100))
    }
    xhr.onerror = () =>
      reject(new ApiError('L’envoi de la vidéo a été interrompu. Vérifiez votre connexion puis réessayez.', 'offline'))
    xhr.ontimeout = xhr.onerror
    xhr.onload = async () => {
      const body = xhr.response as Blob
      if (xhr.status >= 200 && xhr.status < 300) {
        const type = body.type || 'audio/mpeg'
        resolve({ audio: body, extension: type.includes('mp4') ? 'm4a' : 'mp3' })
        return
      }
      let detail = ''
      try {
        detail = JSON.parse(await body.text()).detail
      } catch {
        /* réponse non JSON (coupure de l'hébergeur, par exemple) */
      }
      if (typeof detail !== 'string' || !detail) {
        detail =
          xhr.status === 413
            ? 'Cette vidéo est trop volumineuse pour le serveur.'
            : 'Le serveur n’a pas pu traiter cette vidéo (elle est peut-être trop lourde pour lui). Essayez une vidéo plus courte.'
      }
      reject(new ApiError(detail, String(xhr.status)))
    }
    xhr.send(form(file, fileName))
  })
}

export async function summarize(
  text: string,
  language: Language,
  signal?: AbortSignal,
): Promise<{ text: string; language: string }> {
  const res = await request('/api/summarize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, language }),
    signal,
  })
  return res.json()
}

export async function exportPdf(title: string, text: string): Promise<Blob> {
  const res = await request('/api/export-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, text }),
  })
  return new Blob([await res.arrayBuffer()], { type: 'application/pdf' })
}

export type TargetLanguage = 'fr' | 'en' | 'ar'

export interface TranscriptionResult {
  text: string
  language: string
}

export interface StreamHandlers {
  /** Avancement réel de l'envoi du fichier, de 0 à 100. */
  onUpload?: (percent: number) => void
  /** Avancement réel du traitement : parties terminées sur le total. */
  onProgress?: (done: number, total: number) => void
}

/**
 * Requête dont la réponse arrive ligne par ligne (NDJSON) : lignes `progress`,
 * puis une ligne `result` ou `error`. XMLHttpRequest permet de suivre à la fois
 * l'envoi du fichier et l'arrivée des lignes.
 */
function streamRequest(
  path: string,
  body: FormData | string,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', path)
    if (typeof body === 'string') xhr.setRequestHeader('Content-Type', 'application/json')
    let read = 0
    let result: TranscriptionResult | null = null
    let failure: ApiError | null = null

    const consume = (final: boolean) => {
      const text = xhr.responseText
      let end = text.indexOf('\n', read)
      while (end !== -1 || (final && read < text.length)) {
        const line = text.slice(read, end === -1 ? text.length : end).trim()
        read = end === -1 ? text.length : end + 1
        if (line) {
          try {
            const msg = JSON.parse(line)
            if (msg.type === 'progress') handlers.onProgress?.(msg.done, msg.total)
            else if (msg.type === 'result') result = { text: msg.text, language: msg.language }
            else if (msg.type === 'error')
              failure = new ApiError(msg.detail, msg.code, msg.partial_text || undefined, msg.language || undefined)
          } catch {
            /* ligne incomplète ou illisible : ignorée */
          }
        }
        end = text.indexOf('\n', read)
      }
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) handlers.onUpload?.(Math.round((event.loaded / event.total) * 100))
    }
    xhr.upload.onload = () => handlers.onUpload?.(100)
    xhr.onprogress = () => {
      if (xhr.status >= 200 && xhr.status < 300) consume(false)
    }
    xhr.onerror = () => reject(new ApiError(OFFLINE, 'offline'))
    xhr.onabort = () => reject(new DOMException('Annulé', 'AbortError'))
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        let detail = ''
        try {
          detail = JSON.parse(xhr.responseText).detail
        } catch {
          /* réponse non JSON */
        }
        reject(
          typeof detail === 'string' && detail
            ? new ApiError(detail, String(xhr.status))
            : new ApiError(xhr.status >= 502 ? OFFLINE : 'Une erreur est survenue. Réessayez.', String(xhr.status)),
        )
        return
      }
      consume(true)
      if (failure) reject(failure)
      else if (result) resolve(result)
      else reject(new ApiError('Le traitement a été interrompu. Réessayez.', 'interrupted'))
    }
    signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(body)
  })
}

export function transcribe(
  blob: Blob,
  filename: string,
  language: Language,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  return streamRequest('/api/transcribe', form(blob, filename, { language }), handlers, signal)
}

export async function translate(
  text: string,
  target: TargetLanguage,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const result = await streamRequest('/api/translate', JSON.stringify({ text, target }), { onProgress }, signal)
  return result.text
}
