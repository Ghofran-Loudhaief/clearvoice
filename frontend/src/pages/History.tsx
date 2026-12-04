import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileAudio, FileText, History as HistoryIcon, Mic, NotebookPen, Sparkles, Trash2, Video } from 'lucide-react'
import { Button, Card, EmptyState, PageHeader, cx } from '../components/ui'
import { formatDate, formatTime } from '../lib/audio'
import { useSessions } from '../lib/store'

function Badge({ icon: Icon, children, tone }: { icon: typeof Sparkles; children: string; tone: 'blue' | 'green' }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        tone === 'blue' ? 'bg-brand-50 text-brand-700' : 'bg-emerald-50 text-emerald-700',
      )}
    >
      <Icon className="size-3" aria-hidden />
      {children}
    </span>
  )
}

export default function HistoryPage() {
  const { sessions, current, open, remove, removeAll, ready } = useSessions()
  const navigate = useNavigate()
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)

  if (!ready) return null

  return (
    <div className="animate-rise">
      <PageHeader
        title="Historique"
        subtitle="Vos audios et transcriptions, enregistrés uniquement sur cet appareil."
        action={
          sessions.length > 0 &&
          (confirmAll ? (
            <div className="flex items-center gap-2">
              <span className="text-sm text-slate-600">Tout effacer ?</span>
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  removeAll()
                  setConfirmAll(false)
                }}
              >
                Oui, effacer
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmAll(false)}>
                Annuler
              </Button>
            </div>
          ) : (
            <Button variant="ghost" size="sm" icon={Trash2} onClick={() => setConfirmAll(true)}>
              Tout effacer
            </Button>
          ))
        }
      />

      {sessions.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title="Aucun audio pour le moment"
          text="Les audios que vous importez ou enregistrez apparaîtront ici."
          to="/studio"
          cta="Ajouter un audio"
        />
      ) : (
        <ul className="space-y-3">
          {sessions.map((session) => {
            const Icon = session.origin === 'recording' ? Mic : session.origin === 'video' ? Video : FileAudio
            return (
              <li key={session.id}>
                <Card
                  className={cx(
                    'flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:p-5',
                    session.id === current?.id && 'ring-1 ring-brand-200',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{session.name}</p>
                      <p className="mt-0.5 text-[13px] text-slate-500">
                        {formatDate(session.createdAt)}
                        {session.duration > 0 && ` · ${formatTime(session.duration)}`}
                      </p>
                      {(session.cleaned || session.transcript) && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {session.cleaned && (
                            <Badge icon={Sparkles} tone="blue">
                              Nettoyé
                            </Badge>
                          )}
                          {session.transcript && (
                            <Badge icon={FileText} tone="green">
                              {session.translation ? 'Transcrit et traduit' : 'Transcrit'}
                            </Badge>
                          )}
                          {session.notes && (
                            <Badge icon={NotebookPen} tone="blue">
                              Notes
                            </Badge>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {confirmId === session.id ? (
                      <>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            remove(session.id)
                            setConfirmId(null)
                          }}
                        >
                          Supprimer
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setConfirmId(null)}>
                          Annuler
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            open(session.id)
                            navigate('/nettoyage')
                          }}
                        >
                          Ouvrir
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Supprimer ${session.name}`}
                          onClick={() => setConfirmId(session.id)}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </>
                    )}
                  </div>
                </Card>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
