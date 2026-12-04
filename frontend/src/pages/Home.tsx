import { Link } from 'react-router-dom'
import { ArrowRight, FileText, Mic, ShieldCheck, Sparkles, Upload } from 'lucide-react'
import { Card, buttonClass } from '../components/ui'
import { useSessions } from '../lib/store'

const STEPS = [
  {
    icon: Mic,
    title: 'Importez ou enregistrez',
    text: 'Déposez un audio ou la vidéo d’une réunion, ou enregistrez-vous directement avec votre microphone.',
  },
  {
    icon: Sparkles,
    title: 'Nettoyez votre voix',
    text: 'Ventilation, clavier, circulation : les bruits de fond s’effacent, votre voix reste naturelle.',
  },
  {
    icon: FileText,
    title: 'Obtenez le texte et les notes',
    text: 'Transcription en français, anglais ou arabe, traduction, et notes de réunion prêtes à partager.',
  },
]

export default function Home() {
  const { current } = useSessions()

  return (
    <div className="animate-rise">
      <section className="pb-10 pt-4 text-center sm:pb-14 sm:pt-12">
        <span className="inline-flex items-center gap-2 rounded-full border border-brand-100 bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">
          <Sparkles className="size-3.5" aria-hidden />
          Nettoyage audio et transcription
        </span>
        <h1 className="mx-auto mt-6 max-w-2xl text-balance text-[40px] font-semibold leading-[1.08] tracking-[-0.03em] text-slate-900 sm:text-6xl">
          Votre voix, <span className="text-brand-600">plus claire.</span>
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-pretty text-base leading-relaxed text-slate-500 sm:text-lg">
          Supprimez les bruits de fond de vos enregistrements et de vos réunions, puis obtenez la transcription,
          sa traduction et des notes claires.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link to="/studio" className={buttonClass('primary', 'lg', 'w-full shadow-pop sm:w-auto')}>
            <Upload className="size-[18px]" aria-hidden />
            Importer un audio
          </Link>
          <Link to="/studio?mode=micro" className={buttonClass('secondary', 'lg', 'w-full sm:w-auto')}>
            <Mic className="size-[18px]" aria-hidden />
            Enregistrer ma voix
          </Link>
        </div>
        {current && (
          <Link
            to="/nettoyage"
            className="mt-6 inline-flex max-w-full items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline"
          >
            <span className="truncate">Reprendre « {current.name} »</span>
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </Link>
        )}
      </section>

      <section aria-label="Comment ça marche" className="grid gap-4 md:grid-cols-3">
        {STEPS.map(({ icon: Icon, title, text }, index) => (
          <Card key={title} className="p-6">
            <div className="flex items-center justify-between">
              <span className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="text-sm font-medium tabular-nums text-slate-300">0{index + 1}</span>
            </div>
            <h2 className="mt-5 text-base font-semibold text-slate-900">{title}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-500">{text}</p>
          </Card>
        ))}
      </section>

      <Card className="mt-4 flex flex-col gap-4 p-6 sm:flex-row sm:items-center">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
          <ShieldCheck className="size-5" aria-hidden />
        </span>
        <div>
          <h2 className="text-base font-semibold text-slate-900">Vos enregistrements vous appartiennent</h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">
            L’original est toujours conservé et rien n’est gardé sur le serveur après traitement. Votre audio
            n’est transmis à Google que si vous demandez vous-même une transcription.
          </p>
        </div>
      </Card>
    </div>
  )
}
