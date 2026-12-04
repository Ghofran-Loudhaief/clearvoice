import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Check,
  FileAudio,
  FileText,
  Languages,
  Mic,
  NotebookPen,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Video,
} from 'lucide-react'
import Dropzone from '../components/Dropzone'
import { Card, Notice, buttonClass } from '../components/ui'
import { formatDate, formatTime } from '../lib/audio'
import { useSessions } from '../lib/store'
import { useImport } from '../lib/useImport'

const FEATURES = [
  {
    icon: Sparkles,
    title: 'Une voix nette',
    text: 'Ventilation, clavier, circulation : les bruits de fond s’effacent et votre voix reste naturelle.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Avant / après',
    text: 'Écoutez les deux versions en un clic. L’original est toujours conservé.',
  },
  {
    icon: Video,
    title: 'Réunions en vidéo',
    text: 'Déposez l’enregistrement d’une réunion : ClearVoice en extrait le son.',
  },
  {
    icon: FileText,
    title: 'Transcription fidèle',
    text: 'En français, en anglais ou en arabe, avec détection automatique de la langue.',
  },
  {
    icon: Languages,
    title: 'Traduction',
    text: 'Traduisez le texte obtenu, puis corrigez-le directement dans la page.',
  },
  {
    icon: NotebookPen,
    title: 'Notes de réunion',
    text: 'Résumé, décisions et actions à mener, prêts à partager en PDF.',
  },
]

const STEPS = [
  { title: 'Ajoutez votre audio', text: 'Un fichier, une vidéo de réunion ou un enregistrement au micro.' },
  { title: 'Nettoyez votre voix', text: 'Un clic suffit. Comparez, puis téléchargez le résultat.' },
  { title: 'Récupérez le texte', text: 'Transcription, traduction et notes, quand vous le demandez.' },
]

const ORIGIN_ICON = { import: FileAudio, recording: Mic, video: Video }

export default function Home() {
  const { sessions, open } = useSessions()
  const { importFile, error, busy, busyLabel } = useImport()
  const navigate = useNavigate()
  const recent = sessions.slice(0, 3)

  return (
    <div className="animate-rise">
      {/* Accroche + import direct */}
      <section className="relative -mx-4 -mt-6 overflow-hidden px-4 pb-10 pt-10 sm:-mx-8 sm:-mt-10 sm:px-8 sm:pb-14 sm:pt-16">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(60%_100%_at_50%_0%,var(--color-brand-100),transparent)] opacity-70"
        />
        <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12">
          <div className="text-center lg:text-left">
            <span className="inline-flex items-center gap-2 rounded-full border border-brand-200 bg-white/70 px-3 py-1 text-xs font-medium text-brand-700 backdrop-blur">
              <Sparkles className="size-3.5" aria-hidden />
              Nettoyage audio, transcription et notes
            </span>
            <h1 className="mt-6 text-balance text-[42px] font-semibold leading-[1.05] tracking-[-0.035em] text-slate-900 sm:text-6xl">
              Votre voix, <span className="text-brand-600">plus claire.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-md text-pretty text-base leading-relaxed text-slate-600 sm:text-lg lg:mx-0">
              Supprimez les bruits de fond de vos enregistrements et de vos réunions, puis obtenez le texte, sa
              traduction et des notes claires.
            </p>
            <ul className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-slate-600 lg:justify-start">
              {['Gratuit', 'Sans compte', 'Fichiers non conservés'].map((item) => (
                <li key={item} className="flex items-center gap-1.5">
                  <Check className="size-4 text-brand-600" aria-hidden />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <Card className="p-3 shadow-pop sm:p-4">
              <Dropzone onFile={importFile} busy={busy} busyLabel={busyLabel} />
              <div className="flex items-center gap-3 px-2 py-3 text-xs text-slate-400">
                <span className="h-px flex-1 bg-line" />
                ou
                <span className="h-px flex-1 bg-line" />
              </div>
              <Link to="/studio?mode=micro" className={buttonClass('primary', 'lg', 'w-full')}>
                <Mic className="size-[18px]" aria-hidden />
                Enregistrer ma voix
              </Link>
            </Card>
            {error && (
              <div className="mt-3">
                <Notice kind="error">{error}</Notice>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Reprise des derniers audios */}
      {recent.length > 0 && (
        <section aria-labelledby="recent-title" className="mb-10">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="recent-title" className="text-sm font-semibold text-slate-900">
              Reprendre
            </h2>
            <Link to="/historique" className="flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
              Tout l’historique
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {recent.map((session) => {
              const Icon = ORIGIN_ICON[session.origin] ?? FileAudio
              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => {
                    open(session.id)
                    navigate('/nettoyage')
                  }}
                  className="flex items-center gap-3 rounded-2xl border border-line bg-white p-4 text-left shadow-card transition-colors hover:border-brand-200"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900">{session.name}</span>
                    <span className="block truncate text-[13px] text-slate-500">
                      {formatDate(session.createdAt)}
                      {session.duration > 0 && ` · ${formatTime(session.duration)}`}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* Ce que fait ClearVoice */}
      <section aria-labelledby="features-title">
        <h2 id="features-title" className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
          Tout ce qu’il faut, rien de compliqué
        </h2>
        <p className="mt-1.5 text-[15px] text-slate-500">Un outil pratique pour vos enregistrements et vos réunions.</p>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <Card key={title} className="p-5 transition-colors hover:border-brand-200">
              <span className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <Icon className="size-5" aria-hidden />
              </span>
              <h3 className="mt-4 text-[15px] font-semibold text-slate-900">{title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-500">{text}</p>
            </Card>
          ))}
        </div>
      </section>

      {/* Étapes */}
      <section aria-labelledby="steps-title" className="mt-12">
        <h2 id="steps-title" className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
          Trois étapes
        </h2>
        <Card className="mt-6 grid divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
          {STEPS.map(({ title, text }, index) => (
            <div key={title} className="flex gap-4 p-5 sm:p-6">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white">
                {index + 1}
              </span>
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-500">{text}</p>
              </div>
            </div>
          ))}
        </Card>
      </section>

      {/* Confidentialité */}
      <section className="mt-12 flex flex-col gap-4 rounded-2xl bg-slate-900 p-6 text-white sm:flex-row sm:items-center sm:p-8">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-brand-200">
          <ShieldCheck className="size-5" aria-hidden />
        </span>
        <div className="flex-1">
          <h2 className="text-base font-semibold">Vos enregistrements vous appartiennent</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-300">
            Le nettoyage se fait sans rien envoyer à l’extérieur et aucun fichier n’est gardé sur le serveur. Votre
            audio n’est transmis à Google que si vous demandez vous-même une transcription.
          </p>
        </div>
        <Link to="/studio" className={buttonClass('secondary', 'md', 'shrink-0 border-transparent')}>
          Commencer
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </section>
    </div>
  )
}
