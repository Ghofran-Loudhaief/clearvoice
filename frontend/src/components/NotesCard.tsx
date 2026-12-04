import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, FileDown, NotebookPen } from 'lucide-react'
import { Button, Card, Notice, ProgressBar } from './ui'
import { ApiError, exportPdf, summarize } from '../lib/api'
import type { Language } from '../lib/api'
import { downloadBlob } from '../lib/audio'
import type { Translation } from '../lib/store'
import { useProgress } from '../lib/useProgress'

const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'auto', label: 'Langue de l’audio' },
  { value: 'fr', label: 'Français' },
  { value: 'en', label: 'English' },
  { value: 'ar', label: 'العربية' },
]

/** Notes de réunion rédigées à partir de la transcription, à la demande de l'utilisateur. */
export default function NotesCard({
  name,
  sourceText,
  notes,
  onChange,
  disabled,
}: {
  name: string
  sourceText: string
  notes?: Translation
  onChange: (notes: Translation) => void
  disabled?: boolean
}) {
  const [language, setLanguage] = useState<Language>('auto')
  const [text, setText] = useState(notes?.text ?? '')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [exporting, setExporting] = useState(false)
  const resultRef = useRef<HTMLTextAreaElement>(null)
  // Une seule étape côté Gemini : l'avancement suit le temps habituel pour un texte de cette longueur.
  const percent = useProgress({ active: working, done: 0, total: 1, stepSeconds: 7 + sourceText.length / 5000 })
  const abortRef = useRef<AbortController | null>(null)
  const saveTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!notes) setText('')
  }, [notes])

  useEffect(
    () => () => {
      abortRef.current?.abort()
      window.clearTimeout(saveTimer.current)
    },
    [],
  )

  const run = async () => {
    setError(null)
    setWorking(true)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const result = await summarize(sourceText, language, controller.signal)
      if (!result.text.trim()) {
        setError('Aucune note n’a pu être rédigée à partir de ce texte.')
      } else {
        setText(result.text)
        onChange({ text: result.text, language: result.language, updatedAt: Date.now() })
        window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(err instanceof ApiError ? err.message : 'La rédaction des notes a échoué. Réessayez.')
    } finally {
      setWorking(false)
    }
  }

  const edit = (value: string) => {
    setText(value)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      if (notes) onChange({ ...notes, text: value, updatedAt: Date.now() })
    }, 500)
  }

  const downloadPdf = async () => {
    setError(null)
    setExporting(true)
    try {
      downloadBlob(await exportPdf(name, text), `${name} - notes.pdf`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'La création du PDF a échoué. Réessayez.')
    } finally {
      setExporting(false)
    }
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

  return (
    <Card className="p-5 sm:p-6">
      <h2 className="text-base font-semibold text-slate-900">Notes de réunion</h2>
      <p className="mt-1 text-sm text-slate-500">
        Résumé, points clés, décisions et actions à mener, rédigés à partir du texte ci-dessus. Il sera envoyé à
        Google Gemini.
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor="notes-language" className="sr-only">
          Langue des notes
        </label>
        <select
          id="notes-language"
          value={language}
          disabled={working}
          onChange={(event) => setLanguage(event.target.value as Language)}
          className="block h-10 rounded-[10px] border border-line bg-white px-3 text-sm text-slate-800 shadow-card sm:w-48"
        >
          {LANGUAGES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <Button icon={NotebookPen} onClick={run} disabled={disabled || working}>
          {notes ? 'Rédiger à nouveau' : 'Générer les notes'}
        </Button>
      </div>
      {working && (
        <div className="mt-4 rounded-xl border border-line bg-slate-50/60 p-4">
          <ProgressBar
            percent={percent}
            label={percent < 30 ? 'Lecture de la transcription…' : 'Rédaction des notes…'}
            onCancel={() => abortRef.current?.abort()}
          />
        </div>
      )}

      {error && (
        <div className="mt-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      {notes && !working && (
        <>
          <textarea
            ref={resultRef}
            dir="auto"
            value={text}
            onChange={(event) => edit(event.target.value)}
            aria-label="Notes de réunion (modifiables)"
            spellCheck={false}
            className="mt-4 block min-h-72 w-full resize-y rounded-xl border border-line bg-slate-50/50 p-4 text-[15px] leading-7 text-slate-800 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" icon={copied ? Check : Copy} onClick={copy}>
              {copied ? 'Copié' : 'Copier'}
            </Button>
            <Button variant="secondary" size="sm" icon={FileDown} loading={exporting} onClick={downloadPdf}>
              Télécharger en PDF
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={Download}
              onClick={() =>
                downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${name} - notes.txt`)
              }
            >
              Texte
            </Button>
            <p className="text-xs text-slate-400">Relisez ces notes : elles sont rédigées automatiquement.</p>
          </div>
        </>
      )}
    </Card>
  )
}
