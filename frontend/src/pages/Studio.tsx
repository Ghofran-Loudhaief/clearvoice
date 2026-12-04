import { useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, FileAudio, Mic, Upload, X } from 'lucide-react'
import { AudioPlayer } from '../components/AudioPlayer'
import Dropzone from '../components/Dropzone'
import Recorder from '../components/Recorder'
import { Button, Card, Notice, PageHeader } from '../components/ui'
import { formatTime } from '../lib/audio'
import { useObjectUrl, useSessions } from '../lib/store'
import { useImport } from '../lib/useImport'
import type { Recording } from '../lib/useRecorder'

export default function Studio() {
  const { current, create, close } = useSessions()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { importFile, error, busy, busyLabel } = useImport()
  const recorderRef = useRef<HTMLDivElement>(null)
  const currentUrl = useObjectUrl(current?.original)

  useEffect(() => {
    if (params.get('mode') === 'micro') recorderRef.current?.scrollIntoView({ block: 'center' })
  }, [params])

  const useRecording = (recording: Recording) => {
    const stamp = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date())
    create({
      name: `Enregistrement du ${stamp}`,
      fileName: `enregistrement.${recording.extension}`,
      origin: 'recording',
      duration: recording.duration,
      original: recording.blob,
    })
    navigate('/nettoyage')
  }

  return (
    <div className="animate-rise">
      <PageHeader
        title="Importer ou enregistrer"
        subtitle="Choisissez un audio ou la vidéo d’une réunion, ou enregistrez votre voix maintenant."
      />

      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      {current && (
        <Card className="mb-4 p-5">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <FileAudio className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Audio en cours</p>
              <p className="truncate text-sm font-medium text-slate-900">{current.name}</p>
            </div>
            <Button variant="ghost" size="sm" icon={X} onClick={close} aria-label="Fermer cet audio">
              Fermer
            </Button>
          </div>
          <AudioPlayer src={currentUrl} duration={current.duration} className="mt-4" />
          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              {current.duration > 0 && `Durée ${formatTime(current.duration)} · `}Toujours disponible dans l’historique
            </p>
            <Button size="sm" onClick={() => navigate('/nettoyage')}>
              Continuer
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Upload className="size-[18px] text-brand-600" aria-hidden />
            Importer un fichier
          </h2>
          <p className="mb-5 mt-1 text-sm text-slate-500">Depuis votre ordinateur ou votre téléphone.</p>
          <div className="flex-1">
            <Dropzone onFile={importFile} busy={busy} busyLabel={busyLabel} />
          </div>
        </Card>

        <Card className="flex flex-col p-5 sm:p-6">
          <div ref={recorderRef}>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Mic className="size-[18px] text-brand-600" aria-hidden />
              Enregistrer ma voix
            </h2>
            <p className="mb-5 mt-1 text-sm text-slate-500">Avec le microphone de cet appareil.</p>
          </div>
          <div className="flex min-h-56 flex-1 flex-col">
            <Recorder onUse={useRecording} />
          </div>
        </Card>
      </div>
    </div>
  )
}
