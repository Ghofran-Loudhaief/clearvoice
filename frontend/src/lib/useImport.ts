// Import d'un fichier audio ou d'une vidéo, partagé entre l'accueil et la page d'import.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, extractAudio, getStatus } from './api'
import { baseName, isAcceptedFile, isVideoFile, readDuration } from './audio'
import { useSessions } from './store'
import { extractAacFromVideo } from './videoAudio'

export function useImport() {
  const { create } = useSessions()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<false | 'audio' | 'video'>(false)
  const [stage, setStage] = useState<'read' | 'send'>('send')
  const [sound, setSound] = useState(false)
  const [upload, setUpload] = useState(0)
  const [maxMb, setMaxMb] = useState(200)
  const [maxVideoMb, setMaxVideoMb] = useState(2000)

  useEffect(() => {
    getStatus()
      .then((status) => {
        setMaxMb(status.max_upload_mb)
        if (status.max_video_mb) setMaxVideoMb(status.max_video_mb)
      })
      .catch(() => {})
  }, [])

  // Vidéo de réunion : on n'en garde que le son, la vidéo n'est pas conservée.
  const importVideo = async (file: File) => {
    if (file.size > maxVideoMb * 1024 * 1024) {
      setError(`Cette vidéo est trop volumineuse (maximum ${maxVideoMb} Mo).`)
      return
    }
    setUpload(0)
    setStage('read')
    setSound(false)
    setBusy('video')
    try {
      // On récupère d'abord le son sur cet appareil : il est bien plus léger que la vidéo.
      // Si ce n'est pas possible (format particulier), la vidéo entière est envoyée.
      const local = await extractAacFromVideo(file, setUpload)
      setUpload(0)
      setSound(Boolean(local))
      setStage('send')
      const { audio, extension } = local
        ? await extractAudio(local, `${baseName(file.name)}.aac`, setUpload)
        : await extractAudio(file, file.name, setUpload)
      const duration = await readDuration(audio)
      create({
        name: baseName(file.name),
        fileName: `${baseName(file.name)}.${extension}`,
        origin: 'video',
        duration,
        original: audio,
      })
      navigate('/nettoyage')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible de lire cette vidéo. Réessayez.')
    } finally {
      setBusy(false)
    }
  }

  const importFile = async (file: File) => {
    setError(null)
    if (isVideoFile(file)) {
      await importVideo(file)
      return
    }
    if (!isAcceptedFile(file)) {
      setError(
        'Ce format n’est pas pris en charge. Choisissez un audio (WAV, MP3, M4A) ou une vidéo (MP4, MOV, MKV, WEBM).',
      )
      return
    }
    if (file.size > maxMb * 1024 * 1024) {
      setError(`Ce fichier est trop volumineux (maximum ${maxMb} Mo).`)
      return
    }
    setBusy('audio')
    const duration = await readDuration(file)
    setBusy(false)
    create({ name: baseName(file.name), fileName: file.name, origin: 'import', duration, original: file })
    navigate('/nettoyage')
  }

  return {
    importFile,
    error,
    busy: Boolean(busy),
    busyLabel:
      busy !== 'video'
        ? 'Lecture du fichier…'
        : stage === 'read'
          ? `Lecture du son de la vidéo… ${upload} %`
          : upload < 100
            ? `${sound ? 'Envoi du son' : 'Envoi de la vidéo'}… ${upload} %`
            : 'Préparation du son…',
  }
}
