import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, Languages } from 'lucide-react'
import { Button, Card, Notice, ProgressBar } from './ui'
import { ApiError, translate } from '../lib/api'
import type { TargetLanguage } from '../lib/api'
import { downloadBlob, languageName } from '../lib/audio'
import type { Translation } from '../lib/store'
import { useProgress } from '../lib/useProgress'

const TARGETS: { value: TargetLanguage; label: string }[] = [
  { value: 'fr', label: 'Français' },
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'العربية' },
]

/** Traduction de la transcription, lancée uniquement à la demande de l'utilisateur. */
export default function TranslationCard({
  name,
  sourceText,
  sourceLanguage,
  translation,
  onChange,
  disabled,
}: {
  name: string
  sourceText: string
  sourceLanguage: string
  translation?: Translation
  onChange: (translation: Translation) => void
  disabled?: boolean
}) {
  const [target, setTarget] = useState<TargetLanguage>(
    (translation?.language as TargetLanguage) ?? (sourceLanguage === 'fr' ? 'en' : 'fr'),
  )
  const [text, setText] = useState(translation?.text ?? '')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 1 })
  const resultRef = useRef<HTMLTextAreaElement>(null)
  const percent = useProgress({ active: working, done: progress.done, total: progress.total, stepSeconds: 10 })
  const abortRef = useRef<AbortController | null>(null)
  const saveTimer = useRef<number | undefined>(undefined)

  // La traduction a été effacée ailleurs (nouvelle transcription) : on vide l'affichage.
  useEffect(() => {
    if (!translation) setText('')
  }, [translation])

  useEffect(
    () => () => {
      abortRef.current?.abort()
      window.clearTimeout(saveTimer.current)
    },
    [],
  )

  const run = async () => {
    if (!sourceText.trim()) {
      setError('Il n’y a pas de texte à traduire.')
      return
    }
    setError(null)
    setWorking(true)
    setProgress({ done: 0, total: 1 })
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const result = await translate(
        sourceText,
        target,
        (done, total) => setProgress({ done, total: Math.max(1, total) }),
        controller.signal,
      )
      if (!result.trim()) {
        setError('La traduction est vide. Réessayez.')
      } else {
        setText(result)
        onChange({ text: result, language: target, updatedAt: Date.now() })
        // On amène le résultat sous les yeux de l'utilisateur.
        window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(err instanceof ApiError ? err.message : 'La traduction a échoué. Réessayez.')
    } finally {
      setWorking(false)
    }
  }

  const edit = (value: string) => {
    setText(value)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      if (translation) onChange({ ...translation, text: value, updatedAt: Date.now() })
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

  const sameLanguage = sourceLanguage === target

  return (
    <Card className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold text-slate-900">Traduction</h2>
        {translation && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
            <Languages className="size-3.5" aria-hidden />
            {languageName(translation.language)}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-slate-500">
        Traduisez le texte ci-dessus, corrections comprises. Il sera envoyé à Google Gemini.
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor="target-language" className="sr-only">
          Langue de traduction
        </label>
        <select
          id="target-language"
          value={target}
          disabled={working}
          onChange={(event) => setTarget(event.target.value as TargetLanguage)}
          className="block h-10 rounded-[10px] border border-line bg-white px-3 text-sm text-slate-800 shadow-card sm:w-48"
        >
          {TARGETS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <Button icon={Languages} onClick={run} disabled={disabled || working}>
          {translation ? 'Traduire à nouveau' : 'Traduire'}
        </Button>
      </div>
      {working && (
        <div className="mt-4 rounded-xl border border-line bg-slate-50/60 p-4">
          <ProgressBar
            percent={percent}
            label={
              progress.total > 1
                ? `Traduction · partie ${Math.min(progress.done + 1, progress.total)} sur ${progress.total}`
                : 'Traduction en cours…'
            }
            onCancel={() => abortRef.current?.abort()}
          />
        </div>
      )}
      {sameLanguage && !working && (
        <p className="mt-2 text-[13px] text-slate-500">
          Le texte semble déjà être dans cette langue : choisissez-en une autre pour le traduire.
        </p>
      )}

      {error && (
        <div className="mt-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      {translation && !working && (
        <>
          <textarea
            ref={resultRef}
            dir="auto"
            value={text}
            onChange={(event) => edit(event.target.value)}
            aria-label="Traduction (modifiable)"
            spellCheck={false}
            className="mt-4 block min-h-56 w-full resize-y rounded-xl border border-line bg-slate-50/50 p-4 text-[15px] leading-7 text-slate-800 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" icon={copied ? Check : Copy} onClick={copy}>
              {copied ? 'Copié' : 'Copier'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={Download}
              onClick={() =>
                downloadBlob(
                  new Blob([text], { type: 'text/plain;charset=utf-8' }),
                  `${name} - traduction ${translation.language}.txt`,
                )
              }
            >
              Télécharger
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}
