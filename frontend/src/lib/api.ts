// Client de l'API ClearVoice. Aucune clé n'est manipulée ici : tout passe par le backend.

export type Strength = 'light' | 'balanced' | 'strong'
export type Language = 'auto' | 'fr' | 'en' | 'ar'

export interface ServerStatus {
  ready: boolean
  transcription_available: boolean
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

export async function denoise(
  blob: Blob,
  filename: string,
  strength: Strength,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await request('/api/denoise', { method: 'POST', body: form(blob, filename, { strength }), signal })
  return new Blob([await res.arrayBuffer()], { type: 'audio/wav' })
}

export async function convertToMp3(blob: Blob, filename: string): Promise<Blob> {
  const res = await request('/api/convert', { method: 'POST', body: form(blob, filename) })
  return new Blob([await res.arrayBuffer()], { type: 'audio/mpeg' })
}

/** Extrait le son d'une vidéo. La vidéo elle-même n'est pas conservée. */
export function extractAudio(
  file: File,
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
    xhr.send(form(file, file.name))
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

export async function translate(text: string, target: TargetLanguage, signal?: AbortSignal): Promise<string> {
  const res = await request('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, target }),
    signal,
  })
  return (await res.json()).text
}

export interface TranscriptionResult {
  text: string
  language: string
}

export async function transcribe(
  blob: Blob,
  filename: string,
  language: Language,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<TranscriptionResult> {
  const res = await request('/api/transcribe', {
    method: 'POST',
    body: form(blob, filename, { language }),
    signal,
  })
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: TranscriptionResult | null = null

  const handle = (line: string) => {
    if (!line.trim()) return
    const msg = JSON.parse(line)
    if (msg.type === 'progress') onProgress(msg.done, msg.total)
    else if (msg.type === 'result') result = { text: msg.text, language: msg.language }
    else if (msg.type === 'error')
      throw new ApiError(msg.detail, msg.code, msg.partial_text || undefined, msg.language || undefined)
  }

  for (;;) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    lines.forEach(handle)
    if (done) break
  }
  handle(buffer)
  if (!result) throw new ApiError('La transcription a été interrompue. Réessayez.', 'interrupted')
  return result
}
