import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy, Download, FileText, Languages, RotateCcw } from 'lucide-react'
import { Button, Card, EmptyState, Notice, PageHeader, ProgressBar, Segmented } from '../components/ui'
import { ApiError, cleanedFileName, getStatus, transcribe } from '../lib/api'
import type { Language } from '../lib/api'
import { downloadBlob, languageName } from '../lib/audio'
import { useSessions } from '../lib/store'
import { useProgress } from '../lib/useProgress'
import TranslationCard from '../components/TranslationCard'
import NotesCard from '../components/NotesCard'

type Source = 'original' | 'cleaned'

const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'auto', label: 'Détection automatique' },
  { value: 'fr', label: 'Français' },
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'العربية' },
]

export default function Transcribe() {
  const { current, update, ready } = useSessions()
  const [available, setAvailable] = useState<boolean | null>(null)
  const [provider, setProvider] = useState<'gemini' | 'groq'>('gemini')
  const [source, setSource] = useState<Source>('original')
  const [language, setLanguage] = useState<Language>('auto')
  const [working, setWorking] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [upload, setUpload] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const [redo, setRedo] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const saveTimer = useRef<number | undefined>(undefined)

  // Avancement : l'envoi du fichier compte pour 15 %, la transcription pour le reste.
  const parts = Math.max(1, progress.total)
  const partSeconds = 8 + ((current?.duration ?? 0) / parts) * 0.1
  // Pendant la préparation (découpage côté serveur), on reste à 15 % : le compteur ne recule jamais.
  const transcribing = working && upload >= 100 && progress.total > 0
  const worked = useProgress({ active: transcribing, done: progress.done, total: parts, from: 15, to: 100, stepSeconds: partSeconds })
  const percent = transcribing ? worked : Math.round(upload * 0.15)
  const stage =
    upload < 100
      ? 'Envoi de l’audio…'
      : progress.total === 0
        ? 'Préparation de l’audio…'
        : progress.total > 1
          ? `Transcription · partie ${Math.min(progress.done + 1, progress.total)} sur ${progress.total}`
          : 'Transcription en cours…'

  useEffect(() => {
    getStatus()
      .then((status) => {
        setAvailable(status.transcription_available)
        setProvider(status.transcription_provider ?? 'gemini')
      })
      .catch(() => setAvailable(null))
  }, [])

  // À l'ouverture d'un audio : on reprend sa transcription et sa meilleure source.
  useEffect(() => {
    setText(current?.transcript?.text ?? '')
    setSource(current?.transcript?.source ?? (current?.cleaned ? 'cleaned' : 'original'))
    setError(null)
    setRedo(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id])

  useEffect(
    () => () => {
      abortRef.current?.abort()
      window.clearTimeout(saveTimer.current)
    },
    [],
  )

  if (!ready) return null
  if (!current) {
    return (
      <div className="animate-rise">
        <PageHeader title="Transcription" />
        <EmptyState
          icon={FileText}
          title="Aucun audio sélectionné"
          text="Importez un fichier ou enregistrez votre voix pour obtenir sa transcription."
          to="/studio"
          cta="Ajouter un audio"
        />
      </div>
    )
  }

  const transcript = current.transcript
  const showForm = !transcript || redo

  const run = async () => {
    setError(null)
    setWorking(true)
    setProgress({ done: 0, total: 0 })
    setUpload(0)
    const controller = new AbortController()
    abortRef.current = controller
    const useCleaned = source === 'cleaned' && current.cleaned
    const blob = useCleaned ? current.cleaned! : current.original
    const fileName = useCleaned ? cleanedFileName(blob) : current.fileName
    const save = (value: string, lang: string) => {
      setText(value)
      update({
        transcript: { text: value, language: lang, source: useCleaned ? 'cleaned' : 'original', updatedAt: Date.now() },
        // l'ancienne traduction et les anciennes notes ne correspondent plus au nouveau texte
        translation: undefined,
        notes: undefined,
      })
      setRedo(false)
    }
    try {
      const result = await transcribe(
        blob,
        fileName,
        language,
        { onUpload: setUpload, onProgress: (done, total) => setProgress({ done, total }) },
        controller.signal,
      )
      if (!result.text.trim()) {
        setError('Aucune parole n’a été détectée dans cet audio.')
      } else {
        save(result.text, result.language)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (err instanceof ApiError) {
        if (err.partialText) {
          save(err.partialText, err.language ?? '')
          setError(`${err.message} Le début de la transcription a été conservé ci-dessous.`)
        } else {
          setError(err.message)
        }
      } else {
        setError('La transcription a échoué. Réessayez.')
      }
    } finally {
      setWorking(false)
    }
  }

  const edit = (value: string) => {
    setText(value)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      if (transcript) update({ transcript: { ...transcript, text: value, updatedAt: Date.now() } })
    }, 500)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('La copie a échoué. Sélectionnez le texte puis copiez-le manuellement.')
    }
  }

  const words = text.trim() ? text.trim().split(/\s+/).length : 0

  return (
    <div className="animate-rise">
      <PageHeader title="Transcription" subtitle={`Obtenez le texte de « ${current.name} ».`} />

      <div className="space-y-4">
        {available === false && (
          <Notice kind="warning" title="La transcription n’est pas encore activée">
            Ajoutez votre clé Gemini gratuite dans la configuration du serveur, puis redémarrez-le. La marche à
            suivre est décrite dans le guide d’installation.
          </Notice>
        )}

        {error && <Notice kind="error">{error}</Notice>}

        {working ? (
          <Card className="p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <Languages className="size-5 animate-pulse" aria-hidden />
              </span>
              <div>
                <p className="text-base font-semibold text-slate-900">Transcription en cours</p>
                <p className="text-sm text-slate-500">Gardez cette page ouverte : le texte s’affichera ici.</p>
              </div>
            </div>
            <div className="mt-5">
              <ProgressBar percent={percent} label={stage} onCancel={() => abortRef.current?.abort()} />
            </div>
          </Card>
        ) : (
          showForm && (
            <Card className="p-5 sm:p-6">
              <div className="grid gap-6 sm:grid-cols-2">
                <div>
                  <p className="text-sm font-medium text-slate-900">Audio à transcrire</p>
                  <div className="mt-2">
                    <Segmented<Source>
                      label="Audio à transcrire"
                      value={source}
                      onChange={setSource}
                      options={[
                        { value: 'cleaned', label: 'Nettoyé', disabled: !current.cleaned },
                        { value: 'original', label: 'Original' },
                      ]}
                    />
                  </div>
                  {!current.cleaned && (
                    <p className="mt-2 text-[13px] text-slate-500">
                      <Link to="/nettoyage" className="font-medium text-brand-700 hover:underline">
                        Nettoyez d’abord l’audio
                      </Link>{' '}
                      pour pouvoir transcrire la version nettoyée.
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="language" className="text-sm font-medium text-slate-900">
                    Langue parlée
                  </label>
                  <select
                    id="language"
                    value={language}
                    onChange={(event) => setLanguage(event.target.value as Language)}
                    className="mt-2 block h-11 w-full rounded-xl border border-line bg-white px-3 text-sm text-slate-800 shadow-card"
                  >
                    {LANGUAGES.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-6">
                <Notice>
                  {provider === 'groq'
                    ? 'En cliquant sur « Transcrire », cet audio sera envoyé au service de transcription Groq (modèle Whisper) pour être converti en texte. Évitez les enregistrements confidentiels.'
                    : 'En cliquant sur « Transcrire », cet audio sera envoyé à Google Gemini pour être converti en texte. Avec l’offre gratuite de Gemini, Google peut utiliser les contenus envoyés pour améliorer ses services : évitez les enregistrements confidentiels.'}
                </Notice>
              </div>

              <div className="mt-5 flex flex-wrap gap-2">
                <Button size="lg" icon={FileText} onClick={run} disabled={available === false} className="w-full sm:w-auto">
                  Transcrire
                </Button>
                {redo && (
                  <Button variant="ghost" size="lg" onClick={() => setRedo(false)}>
                    Annuler
                  </Button>
                )}
              </div>
            </Card>
          )
        )}

        {transcript && !working && (
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900">Texte</h2>
                {transcript.language && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
                    <Languages className="size-3.5" aria-hidden />
                    {languageName(transcript.language)}
                  </span>
                )}
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  {transcript.source === 'cleaned' ? 'Audio nettoyé' : 'Audio original'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" icon={copied ? Check : Copy} onClick={copy}>
                  {copied ? 'Copié' : 'Copier'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Download}
                  onClick={() =>
                    downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${current.name} - transcription.txt`)
                  }
                >
                  Télécharger
                </Button>
              </div>
            </div>
            <textarea
              dir="auto"
              value={text}
              onChange={(event) => edit(event.target.value)}
              aria-label="Transcription (modifiable)"
              spellCheck={false}
              className="mt-4 block min-h-72 w-full resize-y rounded-xl border border-line bg-slate-50/50 p-4 text-[15px] leading-7 text-slate-800 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-400">
                {words} mot{words > 1 ? 's' : ''} · Vous pouvez corriger le texte directement, il est enregistré
                automatiquement.
              </p>
              {!redo && (
                <Button variant="ghost" size="sm" icon={RotateCcw} onClick={() => setRedo(true)}>
                  Refaire la transcription
                </Button>
              )}
            </div>
          </Card>
        )}

        {transcript && !working && (
          <NotesCard
            key={`notes-${current.id}`}
            name={current.name}
            sourceText={text}
            notes={current.notes}
            onChange={(notes) => update({ notes })}
            disabled={available === false}
          />
        )}

        {transcript && !working && (
          <TranslationCard
            key={current.id}
            name={current.name}
            sourceText={text}
            sourceLanguage={transcript.language}
            translation={current.translation}
            onChange={(translation) => update({ translation })}
            disabled={available === false}
          />
        )}
      </div>
    </div>
  )
}
