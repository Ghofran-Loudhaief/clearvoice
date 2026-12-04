// Enregistrement au microphone : WebRTC (getUserMedia) + MediaRecorder,
// avec un indicateur de niveau calculé par la Web Audio API.
import { useCallback, useEffect, useRef, useState } from 'react'
import { blobToWav } from './audio'

export type RecorderState = 'idle' | 'requesting' | 'recording' | 'paused' | 'processing' | 'done'

export interface Recording {
  blob: Blob
  duration: number
  extension: string
}

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
const MAX_WAV_SECONDS = 20 * 60 // au-delà, on garde le format compact du navigateur

export function useRecorder() {
  const [state, setState] = useState<RecorderState>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [recording, setRecording] = useState<Recording | null>(null)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const ctxRef = useRef<AudioContext | null>(null)
  const frameRef = useRef(0)
  const chunksRef = useRef<Blob[]>([])
  const timeRef = useRef({ total: 0, since: 0, running: false })
  const cancelledRef = useRef(false)

  const currentElapsed = () => {
    const t = timeRef.current
    return t.total + (t.running ? (performance.now() - t.since) / 1000 : 0)
  }

  const release = useCallback(() => {
    cancelAnimationFrame(frameRef.current)
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    ctxRef.current?.close().catch(() => {})
    ctxRef.current = null
    setLevel(0)
  }, [])

  useEffect(
    () => () => {
      cancelledRef.current = true
      if (recorderRef.current?.state !== 'inactive') recorderRef.current?.stop()
      release()
    },
    [release],
  )

  const start = useCallback(async () => {
    setError(null)
    setRecording(null)
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Ce navigateur ne permet pas d’enregistrer. Importez plutôt un fichier audio.')
      return
    }
    setState('requesting')
    let stream: MediaStream
    try {
      // On capte le son brut : le nettoyage est fait ensuite par ClearVoice,
      // ce qui permet de conserver un véritable original.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      })
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ''
      setError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'L’accès au microphone a été refusé. Autorisez-le dans votre navigateur puis réessayez.'
          : name === 'NotFoundError'
            ? 'Aucun microphone n’a été détecté sur cet appareil.'
            : 'Impossible d’accéder au microphone.',
      )
      setState('idle')
      return
    }
    streamRef.current = stream
    cancelledRef.current = false

    const mimeType = MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type))
    const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 192_000 })
    recorderRef.current = recorder
    chunksRef.current = []
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunksRef.current.push(event.data)
    }
    recorder.onstop = async () => {
      const duration = timeRef.current.total
      release()
      if (cancelledRef.current) return
      const type = recorder.mimeType || mimeType || 'audio/webm'
      const raw = new Blob(chunksRef.current, { type })
      chunksRef.current = []
      if (!raw.size) {
        setError('L’enregistrement est vide. Réessayez.')
        setState('idle')
        return
      }
      setState('processing')
      let result: Recording = {
        blob: raw,
        duration,
        extension: type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm',
      }
      if (duration <= MAX_WAV_SECONDS) {
        try {
          const { wav, duration: exact } = await blobToWav(raw)
          result = { blob: wav, duration: exact, extension: 'wav' }
        } catch {
          /* on conserve le format d'origine */
        }
      }
      if (cancelledRef.current) return
      setRecording(result)
      setState('done')
    }

    // Indicateur de niveau
    const ctx = new AudioContext()
    ctxRef.current = ctx
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    ctx.createMediaStreamSource(stream).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    let smooth = 0
    const tick = () => {
      analyser.getFloatTimeDomainData(samples)
      let sum = 0
      for (const v of samples) sum += v * v
      const rms = Math.sqrt(sum / samples.length)
      const target = recorderRef.current?.state === 'recording' ? Math.min(1, rms * 6) : 0
      smooth = target > smooth ? target : smooth * 0.9 + target * 0.1
      setLevel(smooth)
      setElapsed(currentElapsed())
      frameRef.current = requestAnimationFrame(tick)
    }

    timeRef.current = { total: 0, since: performance.now(), running: true }
    setElapsed(0)
    recorder.start(1000)
    setState('recording')
    tick()
  }, [release])

  const pause = useCallback(() => {
    const recorder = recorderRef.current
    if (recorder?.state !== 'recording') return
    recorder.pause()
    timeRef.current = { total: currentElapsed(), since: 0, running: false }
    setState('paused')
  }, [])

  const resume = useCallback(() => {
    const recorder = recorderRef.current
    if (recorder?.state !== 'paused') return
    recorder.resume()
    timeRef.current = { ...timeRef.current, since: performance.now(), running: true }
    setState('recording')
  }, [])

  const stop = useCallback(() => {
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive') return
    timeRef.current = { total: currentElapsed(), since: 0, running: false }
    setElapsed(timeRef.current.total)
    recorder.stop()
  }, [])

  const reset = useCallback(() => {
    cancelledRef.current = true
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
    release()
    setRecording(null)
    setElapsed(0)
    setError(null)
    setState('idle')
  }, [release])

  return { state, elapsed, level, error, recording, start, pause, resume, stop, reset }
}
