import { Check, LoaderCircle, Mic, Pause, Play, RotateCcw, Square } from 'lucide-react'
import { AudioPlayer } from './AudioPlayer'
import { Button, Notice, cx } from './ui'
import { formatTime } from '../lib/audio'
import { useObjectUrl } from '../lib/store'
import { useRecorder } from '../lib/useRecorder'
import type { Recording } from '../lib/useRecorder'

const BARS = 28

function LevelMeter({ level, active }: { level: number; active: boolean }) {
  const lit = Math.round(level * BARS)
  return (
    <div className="flex h-8 items-center justify-center gap-[3px]" aria-hidden>
      {Array.from({ length: BARS }, (_, i) => (
        <span
          key={i}
          className={cx(
            'w-1 rounded-full transition-all duration-75',
            active && i < lit ? 'h-6 bg-brand-500' : 'h-2 bg-slate-200',
          )}
        />
      ))}
    </div>
  )
}

export default function Recorder({ onUse }: { onUse: (recording: Recording) => void }) {
  const rec = useRecorder()
  const previewUrl = useObjectUrl(rec.recording?.blob)
  const live = rec.state === 'recording' || rec.state === 'paused'

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-1 flex-col items-center justify-center py-2 text-center">
        {rec.state === 'done' && rec.recording ? (
          <div className="w-full">
            <p className="text-sm font-medium text-slate-900">Enregistrement terminé</p>
            <p className="mt-0.5 text-sm text-slate-500">Réécoutez-le avant de continuer.</p>
            <AudioPlayer src={previewUrl} duration={rec.recording.duration} className="mt-5" />
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <Button icon={Check} onClick={() => onUse(rec.recording!)}>
                Utiliser cet enregistrement
              </Button>
              <Button variant="secondary" icon={RotateCcw} onClick={rec.reset}>
                Recommencer
              </Button>
            </div>
          </div>
        ) : rec.state === 'processing' ? (
          <div className="flex flex-col items-center gap-3 py-6 text-sm text-slate-500">
            <LoaderCircle className="size-6 animate-spin text-brand-600" aria-hidden />
            Préparation de l’enregistrement…
          </div>
        ) : (
          <>
            <p
              className={cx(
                'text-4xl font-semibold tabular-nums tracking-tight',
                live ? 'text-slate-900' : 'text-slate-300',
              )}
              aria-live="off"
            >
              {formatTime(rec.elapsed)}
            </p>
            <p className="mt-1 flex h-5 items-center gap-2 text-sm text-slate-500" aria-live="polite">
              {rec.state === 'recording' && (
                <>
                  <span className="size-2 animate-pulse rounded-full bg-red-500" />
                  Enregistrement en cours
                </>
              )}
              {rec.state === 'paused' && 'En pause'}
              {rec.state === 'requesting' && 'Autorisez l’accès au microphone…'}
              {rec.state === 'idle' && 'Prêt à enregistrer'}
            </p>
            <div className="mt-4 w-full">
              <LevelMeter level={rec.level} active={rec.state === 'recording'} />
            </div>

            <div className="mt-6 flex items-center justify-center gap-3">
              {!live ? (
                <Button size="lg" icon={Mic} onClick={rec.start} loading={rec.state === 'requesting'}>
                  Commencer l’enregistrement
                </Button>
              ) : (
                <>
                  {rec.state === 'recording' ? (
                    <Button variant="secondary" size="lg" icon={Pause} onClick={rec.pause}>
                      Pause
                    </Button>
                  ) : (
                    <Button variant="secondary" size="lg" icon={Play} onClick={rec.resume}>
                      Reprendre
                    </Button>
                  )}
                  <Button size="lg" icon={Square} onClick={rec.stop} className="bg-red-600 hover:bg-red-700 active:bg-red-700">
                    Arrêter
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {rec.error && (
        <div className="mt-4">
          <Notice kind="error">{rec.error}</Notice>
        </div>
      )}
    </div>
  )
}
