import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Download, FileAudio, FileText, Mic, RotateCcw, Sparkles } from 'lucide-react'
import { AudioPlayer, ComparePlayer } from '../components/AudioPlayer'
import { Button, Card, EmptyState, Notice, PageHeader, buttonClass, cx } from '../components/ui'
import { ApiError, cleanedFileName, convertToMp3, convertToWav, denoise, getStatus } from '../lib/api'
import type { Strength } from '../lib/api'
import { downloadBlob, formatTime } from '../lib/audio'
import { useObjectUrl, useSessions } from '../lib/store'

const STRENGTHS: { value: Strength; label: string; hint: string }[] = [
  { value: 'light', label: 'Léger', hint: 'Garde un peu d’ambiance' },
  { value: 'balanced', label: 'Équilibré', hint: 'Recommandé' },
  { value: 'strong', label: 'Intense', hint: 'Lieux très bruyants' },
]
// Proposé seulement si le serveur dispose d'une licence LALAL.AI.
const ONLINE = { value: 'online' as Strength, label: 'Maximum', hint: 'Meilleure qualité · en ligne' }

export default function Clean() {
  const { current, update, ready } = useSessions()
  const [strength, setStrength] = useState<Strength>(current?.strength ?? 'balanced')
  const [online, setOnline] = useState(false)
  useEffect(() => {
    getStatus()
      .then((status) => {
        const available = Boolean(status.online_denoise_available)
        setOnline(available)
        if (available && !current?.strength) setStrength('online')
      })
      .catch(() => setOnline(false))
  }, [])
  // Quand il est disponible, le service en ligne est proposé en premier et choisi par défaut.
  const options = online ? [ONLINE, ...STRENGTHS] : STRENGTHS
  const [fellBack, setFellBack] = useState(false)
  const [working, setWorking] = useState(false)
  const [converting, setConverting] = useState<'wav' | 'mp3' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const originalUrl = useObjectUrl(current?.original)
  const cleanedUrl = useObjectUrl(current?.cleaned)

  useEffect(() => {
    setStrength(current?.strength ?? (online ? 'online' : 'balanced'))
    setError(null)
    setFellBack(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id])

  useEffect(() => () => abortRef.current?.abort(), [])

  if (!ready) return null
  if (!current) {
    return (
      <div className="animate-rise">
        <PageHeader title="Nettoyage" />
        <EmptyState
          icon={Mic}
          title="Aucun audio sélectionné"
          text="Importez un fichier ou enregistrez votre voix pour commencer."
          to="/studio"
          cta="Ajouter un audio"
        />
      </div>
    )
  }

  const run = async () => {
    setError(null)
    setFellBack(false)
    setWorking(true)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const { cleaned, fellBack } = await denoise(current.original, current.fileName, strength, controller.signal)
      update({ cleaned, strength })
      setFellBack(fellBack)
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof ApiError ? err.message : 'Le nettoyage a échoué. Réessayez.')
      }
    } finally {
      setWorking(false)
    }
  }

  const download = async (format: 'wav' | 'mp3') => {
    const cleaned = current.cleaned
    if (!cleaned) return
    setError(null)
    setConverting(format)
    try {
      let file = cleaned
      if (format === 'mp3') file = await convertToMp3(cleaned, cleanedFileName(cleaned))
      else if (cleaned.type !== 'audio/wav') file = await convertToWav(cleaned, cleanedFileName(cleaned))
      downloadBlob(file, `${current.name} - nettoyé.${format}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Le téléchargement a échoué. Réessayez.')
    } finally {
      setConverting(null)
    }
  }

  const done = Boolean(current.cleaned)
  const changed = done && strength !== current.strength

  return (
    <div className="animate-rise">
      <PageHeader
        title="Nettoyage"
        subtitle="Supprimez les bruits de fond et comparez le résultat avec l’original."
      />

      <div className="space-y-4">
        <Card className="p-5 sm:p-6">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <FileAudio className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold text-slate-900">{current.name}</p>
              <p className="text-sm text-slate-500">
                {current.origin === 'recording' ? 'Enregistrement' : current.origin === 'video' ? 'Son extrait d’une vidéo' : 'Fichier importé'}
                {current.duration > 0 && ` · ${formatTime(current.duration)}`}
              </p>
            </div>
            <Link to="/studio" className={buttonClass('ghost', 'sm')}>
              Changer
            </Link>
          </div>

          {!done && <AudioPlayer src={originalUrl} duration={current.duration} className="mt-5" />}

          {done && (
            <div className="mt-5 rounded-xl border border-line bg-slate-50/60 p-4 sm:p-5">
              <ComparePlayer originalSrc={originalUrl} cleanedSrc={cleanedUrl} duration={current.duration} />
            </div>
          )}
        </Card>

        {error && <Notice kind="error">{error}</Notice>}
        {fellBack && (
          <Notice>
            Le service LALAL.AI n’a pas répondu : ClearVoice a nettoyé l’audio lui-même, avec son niveau Intense.
          </Notice>
        )}

        {working ? (
          <Card className="p-6 sm:p-8">
            <div className="flex flex-col items-center text-center">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
                <Sparkles className="size-6 animate-pulse" aria-hidden />
              </span>
              <p className="mt-4 text-base font-semibold text-slate-900" role="status">
                Nettoyage en cours…
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {strength === 'online'
                  ? 'Envoi au service LALAL.AI et attente du résultat…'
                  : 'Cela peut prendre de quelques secondes à quelques minutes selon la durée.'}
              </p>
              <div className="mt-5 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-100">
                <div className="animate-slide h-full w-1/3 rounded-full bg-brand-600" />
              </div>
              <Button variant="ghost" size="sm" className="mt-4" onClick={() => abortRef.current?.abort()}>
                Annuler
              </Button>
            </div>
          </Card>
        ) : (
          <Card className="p-5 sm:p-6">
            <h2 className="text-base font-semibold text-slate-900">
              {done ? 'Ajuster le nettoyage' : 'Niveau de nettoyage'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {done
                ? 'Le résultat ne vous convient pas ? Essayez un autre niveau.'
                : online
                  ? 'Le niveau Maximum donne le meilleur résultat ; les autres restent traités sur notre serveur.'
                  : 'Le niveau équilibré convient à la plupart des enregistrements.'}
            </p>
            <div
              role="radiogroup"
              aria-label="Niveau de nettoyage"
              className={cx('mt-4 grid gap-2', online ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3')}
            >
              {options.map((option) => {
                const active = strength === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setStrength(option.value)}
                    className={cx(
                      'rounded-xl border px-4 py-3 text-left transition-colors',
                      active
                        ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500'
                        : 'border-line bg-white hover:border-slate-300',
                    )}
                  >
                    <span className={cx('block text-sm font-medium', active ? 'text-brand-700' : 'text-slate-900')}>
                      {option.label}
                    </span>
                    <span className="mt-0.5 block text-[13px] text-slate-500">{option.hint}</span>
                  </button>
                )
              })}
            </div>

            {strength === 'online' && (
              <p className="mt-3 text-[13px] text-slate-500">
                Avec ce niveau, votre audio est envoyé au service en ligne LALAL.AI, puis supprimé chez eux dès le
                résultat reçu. Les autres niveaux restent traités sur le serveur de ClearVoice.
              </p>
            )}

            <div className="mt-5">
              {!done ? (
                <Button size="lg" icon={Sparkles} onClick={run} className="w-full shadow-pop sm:w-auto">
                  Nettoyer ma voix
                </Button>
              ) : (
                <Button variant={changed ? 'primary' : 'secondary'} icon={RotateCcw} onClick={run}>
                  Nettoyer à nouveau
                </Button>
              )}
            </div>
          </Card>
        )}

        {done && !working && (
          <Card className="p-5 sm:p-6">
            <h2 className="text-base font-semibold text-slate-900">Votre audio est prêt</h2>
            <p className="mt-1 text-sm text-slate-500">
              Téléchargez la version nettoyée. L’original reste disponible à tout moment.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                icon={Download}
                loading={converting === 'wav'}
                disabled={converting !== null}
                onClick={() => download('wav')}
              >
                Télécharger en WAV
              </Button>
              <Button
                variant="secondary"
                icon={Download}
                loading={converting === 'mp3'}
                disabled={converting !== null}
                onClick={() => download('mp3')}
              >
                Télécharger en MP3
              </Button>
              <Button variant="ghost" onClick={() => downloadBlob(current.original, current.fileName)}>
                Original
              </Button>
            </div>
            <div className="mt-5 flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-center gap-2 text-sm text-slate-600">
                <FileText className="size-4 text-brand-600" aria-hidden />
                Envie d’obtenir le texte de cet audio ?
              </p>
              <Link to="/transcription" className={buttonClass('secondary', 'md')}>
                Transcrire
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </Card>
        )}

        {!done && !working && (
          <p className="text-center text-sm text-slate-500">
            Vous pouvez aussi{' '}
            <Link to="/transcription" className="font-medium text-brand-700 hover:underline">
              transcrire directement l’original
            </Link>
            .
          </p>
        )}
      </div>
    </div>
  )
}
