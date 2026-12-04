// Extraction du son d'une vidéo directement dans le navigateur.
//
// Une vidéo MP4 contient l'image et le son côte à côte. Le son ne pèse en général
// que quelques pour cent du fichier : en ne récupérant que lui, on évite d'envoyer
// toute la vidéo au serveur. Le son (AAC) est recopié tel quel, sans réencodage.

const PARSE_CHUNK = 1024 * 1024 // lecture de l'en-tête de la vidéo, par blocs de 1 Mo
const READ_WINDOW = 128 * 1024 // lecture du son, par fenêtres de 128 Ko
const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]

interface AudioTrack {
  id: number
  sampleRateIndex: number
  channels: number
}

/** Lit la structure de la vidéo (sans charger l'image) et renvoie la piste son, si elle est exploitable. */
async function findAudioTrack(file: Blob) {
  // Chargée seulement quand une vidéo est importée, pour ne pas alourdir l'ouverture du site.
  const { createFile, MP4BoxBuffer } = await import('mp4box')
  const mp4 = createFile()
  let track: AudioTrack | null = null
  let ready = false
  let failed = false

  mp4.onError = () => {
    failed = true
  }
  mp4.onReady = (info) => {
    ready = true
    const audio = info.audioTracks?.[0]
    if (!audio || info.isFragmented) return
    // AAC « LC » uniquement : c'est le son de la quasi-totalité des vidéos MP4.
    if (audio.codec !== 'mp4a.40.2' || !audio.audio) return
    const sampleRateIndex = SAMPLE_RATES.indexOf(audio.audio.sample_rate)
    const channels = audio.audio.channel_count
    if (sampleRateIndex < 0 || channels < 1 || channels > 6) return
    track = { id: audio.id, sampleRateIndex, channels }
  }

  let offset = 0
  for (let guard = 0; guard < 20000 && offset < file.size && !ready && !failed; guard++) {
    const end = Math.min(offset + PARSE_CHUNK, file.size)
    const buffer = MP4BoxBuffer.fromArrayBuffer(await file.slice(offset, end).arrayBuffer(), offset)
    // mp4box indique où reprendre la lecture : il saute de lui-même le bloc image + son.
    const next = mp4.appendBuffer(buffer, end >= file.size)
    offset = typeof next === 'number' && next > offset ? next : end
  }
  if (!ready || failed || !track) return null
  const found: AudioTrack = track
  const samples = mp4.getTrackById(found.id)?.samples ?? []
  return samples.length ? { track: found, samples } : null
}

/** En-tête ADTS de 7 octets : il rend chaque trame AAC lisible seule, hors du fichier MP4. */
function adtsHeader(track: AudioTrack, payload: number): Uint8Array {
  const length = payload + 7
  const header = new Uint8Array(7)
  header[0] = 0xff
  header[1] = 0xf1
  header[2] = (1 << 6) | (track.sampleRateIndex << 2) | (track.channels >> 2)
  header[3] = ((track.channels & 3) << 6) | (length >> 11)
  header[4] = (length >> 3) & 0xff
  header[5] = ((length & 7) << 5) | 0x1f
  header[6] = 0xfc
  return header
}

/**
 * Renvoie le son de la vidéo (fichier .aac), ou `null` si ce n'est pas possible ici
 * (autre format que MP4/MOV, autre codec que l'AAC…) : l'appelant envoie alors la vidéo entière.
 */
export async function extractAacFromVideo(
  file: Blob,
  onProgress: (percent: number) => void = () => {},
): Promise<Blob | null> {
  let found: Awaited<ReturnType<typeof findAudioTrack>>
  try {
    found = await findAudioTrack(file)
  } catch {
    return null
  }
  if (!found) return null
  const { track, samples } = found

  const parts: BlobPart[] = []
  let pending: Uint8Array[] = []
  let pendingSize = 0
  const flush = () => {
    if (!pendingSize) return
    const merged = new Uint8Array(pendingSize)
    let at = 0
    for (const piece of pending) {
      merged.set(piece, at)
      at += piece.length
    }
    parts.push(merged)
    pending = []
    pendingSize = 0
  }

  let window = new Uint8Array(0)
  let windowStart = 0
  try {
    for (let i = 0; i < samples.length; i++) {
      const { offset, size } = samples[i]
      if (size <= 0 || size > 8191 - 7 || offset + size > file.size) return null
      if (offset < windowStart || offset + size > windowStart + window.length) {
        const end = Math.min(file.size, offset + Math.max(READ_WINDOW, size))
        window = new Uint8Array(await file.slice(offset, end).arrayBuffer())
        windowStart = offset
      }
      pending.push(adtsHeader(track, size), window.slice(offset - windowStart, offset - windowStart + size))
      pendingSize += size + 7
      if (pendingSize > 4 * 1024 * 1024) flush()
      if (i % 500 === 0) onProgress(Math.round((i / samples.length) * 100))
    }
  } catch {
    return null
  }
  flush()
  onProgress(100)
  return new Blob(parts, { type: 'audio/aac' })
}
