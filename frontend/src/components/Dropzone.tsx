import { useRef, useState } from 'react'
import { LoaderCircle, Upload } from 'lucide-react'
import { ACCEPT_ATTR } from '../lib/audio'
import { buttonClass, cx } from './ui'

export default function Dropzone({
  onFile,
  busy,
  busyLabel,
}: {
  onFile: (file: File) => void
  busy?: boolean
  busyLabel?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        const file = event.dataTransfer.files[0]
        if (file && !busy) onFile(file)
      }}
      className={cx(
        'flex h-full min-h-56 flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors',
        over ? 'border-brand-500 bg-brand-50' : 'border-slate-200 bg-slate-50/60',
      )}
    >
      <span className="flex size-12 items-center justify-center rounded-2xl bg-white text-brand-600 shadow-card ring-1 ring-line">
        {busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Upload className="size-5" aria-hidden />}
      </span>
      <p className="mt-4 text-sm font-medium text-slate-900" aria-live="polite">
        {busy && busyLabel ? busyLabel : 'Déposez un audio ou une vidéo ici'}
      </p>
      <p className="mt-1 text-sm text-slate-500">Audio : WAV, MP3, M4A · Vidéo : MP4, MOV, MKV, WEBM</p>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        className="sr-only"
        aria-label="Choisir un fichier audio ou vidéo"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) onFile(file)
          event.target.value = ''
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        className={buttonClass('secondary', 'md', 'mt-5')}
      >
        Parcourir mes fichiers
      </button>
    </div>
  )
}
