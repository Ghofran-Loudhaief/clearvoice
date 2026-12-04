import { NavLink, Outlet, Link, useLocation } from 'react-router-dom'
import { useEffect } from 'react'
import { AudioLines, FileText, History, House, Mic, ShieldCheck, Sparkles } from 'lucide-react'
import { cx } from './ui'
import { useSessions } from '../lib/store'

const NAV = [
  { to: '/', label: 'Accueil', short: 'Accueil', icon: House },
  { to: '/studio', label: 'Importer et enregistrer', short: 'Audio', icon: Mic },
  { to: '/nettoyage', label: 'Nettoyage', short: 'Nettoyage', icon: Sparkles },
  { to: '/transcription', label: 'Transcription', short: 'Texte', icon: FileText },
  { to: '/historique', label: 'Historique', short: 'Historique', icon: History },
]

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="ClearVoice — Accueil">
      <span className="flex size-8 items-center justify-center rounded-[10px] bg-brand-600 text-white shadow-sm">
        <AudioLines className="size-[18px]" aria-hidden />
      </span>
      <span className="text-[17px] font-semibold tracking-tight text-slate-900">ClearVoice</span>
    </Link>
  )
}

export default function Layout() {
  const { current } = useSessions()
  const { pathname } = useLocation()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  return (
    <div className="min-h-dvh lg:pl-64">
      {/* Barre latérale (ordinateur) */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col border-r border-line bg-white px-4 py-5 lg:flex">
        <div className="px-2">
          <Logo />
        </div>
        <nav className="mt-8 flex flex-col gap-1" aria-label="Navigation principale">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                cx(
                  'flex h-10 items-center gap-3 rounded-[10px] px-3 text-sm font-medium transition-colors',
                  isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                )
              }
            >
              <Icon className="size-[18px]" aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto space-y-3">
          {current && (
            <Link
              to="/nettoyage"
              className="block rounded-xl border border-line bg-slate-50/70 px-3 py-2.5 transition-colors hover:border-slate-300"
            >
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">Audio en cours</p>
              <p className="mt-0.5 truncate text-sm font-medium text-slate-800">{current.name}</p>
            </Link>
          )}
          <p className="flex items-start gap-2 px-2 text-xs leading-relaxed text-slate-400">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Vos fichiers ne sont pas conservés sur le serveur.
          </p>
        </div>
      </aside>

      {/* En-tête (mobile) */}
      <header className="sticky top-0 z-20 flex h-14 items-center border-b border-line bg-white/85 px-4 backdrop-blur lg:hidden">
        <Logo />
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-6 sm:px-8 sm:pt-10 lg:pb-16">
        <Outlet />
      </main>

      {/* Navigation basse (mobile) */}
      <nav
        aria-label="Navigation principale"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        {NAV.map(({ to, short, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              cx(
                'flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium',
                isActive ? 'text-brand-600' : 'text-slate-500',
              )
            }
          >
            <Icon className="size-5" aria-hidden />
            {short}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
