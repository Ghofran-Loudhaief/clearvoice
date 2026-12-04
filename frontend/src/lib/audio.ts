// Utilitaires audio côté navigateur (Web Audio API).

export const ACCEPTED_EXTENSIONS = ['.wav', '.mp3', '.m4a']
export const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']
export const ACCEPT_ATTR =
  '.wav,.mp3,.m4a,.mp4,.mov,.mkv,.webm,.avi,.m4v,audio/wav,audio/x-wav,audio/mpeg,audio/mp4,audio/x-m4a,video/*'

export function isAcceptedFile(file: File): boolean {
  const name = file.name.toLowerCase()
  return ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))
}

export function isVideoFile(file: File): boolean {
  const name = file.name.toLowerCase()
  return VIDEO_EXTENSIONS.some((ext) => name.endsWith(ext))
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = h ? String(m).padStart(2, '0') : String(m)
  return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`
}

export function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(timestamp)
}

export function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '')
}

/** Nom de fichier sûr sur tous les systèmes (sans accents ni caractères interdits). */
export function safeFileName(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\\/:*?"<>|«»]/g, '-')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[-\s]+/, '')
      .trim() || 'clearvoice'
  )
}

export function downloadBlob(blob: Blob, name: string) {
  const fileName = safeFileName(name)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** Durée d'un fichier audio, lue par le navigateur. */
export function readDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob)
    const el = new Audio()
    const finish = (value: number) => {
      URL.revokeObjectURL(url)
      resolve(Number.isFinite(value) && value > 0 ? value : 0)
    }
    el.preload = 'metadata'
    el.onloadedmetadata = () => finish(el.duration)
    el.onerror = () => finish(0)
    el.src = url
  })
}

/**
 * Convertit un enregistrement du navigateur (WebM/MP4) en WAV mono :
 * durée fiable, déplacement dans la lecture et compatibilité partout.
 */
export async function blobToWav(blob: Blob): Promise<{ wav: Blob; duration: number }> {
  const ctx = new AudioContext()
  try {
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer())
    const length = buffer.length
    const mono = new Float32Array(length)
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c)
      for (let i = 0; i < length; i++) mono[i] += data[i] / buffer.numberOfChannels
    }
    const view = new DataView(new ArrayBuffer(44 + length * 2))
    const text = (offset: number, value: string) => {
      for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
    }
    text(0, 'RIFF')
    view.setUint32(4, 36 + length * 2, true)
    text(8, 'WAVE')
    text(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, buffer.sampleRate, true)
    view.setUint32(28, buffer.sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    text(36, 'data')
    view.setUint32(40, length * 2, true)
    for (let i = 0; i < length; i++) {
      const v = Math.max(-1, Math.min(1, mono[i]))
      view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true)
    }
    return { wav: new Blob([view.buffer], { type: 'audio/wav' }), duration: buffer.duration }
  } finally {
    ctx.close().catch(() => {})
  }
}

export const LANGUAGE_NAMES: Record<string, string> = {
  fr: 'Français',
  en: 'Anglais',
  ar: 'Arabe',
  es: 'Espagnol',
  de: 'Allemand',
  it: 'Italien',
}

export function languageName(code: string): string {
  if (!code) return ''
  if (LANGUAGE_NAMES[code]) return LANGUAGE_NAMES[code]
  try {
    const name = new Intl.DisplayNames(['fr'], { type: 'language' }).of(code)
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : code
  } catch {
    return code
  }
}
