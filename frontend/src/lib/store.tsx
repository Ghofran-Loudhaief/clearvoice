// Séances de travail : audio original, audio nettoyé et transcription.
// Tout est conservé dans le navigateur (IndexedDB), rien sur le serveur.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { clear, createStore, del, set, values } from 'idb-keyval'
import type { Strength } from './api'

export interface Transcript {
  text: string
  language: string
  source: 'original' | 'cleaned'
  updatedAt: number
}

export interface Translation {
  text: string
  language: string
  updatedAt: number
}

export interface Session {
  id: string
  name: string
  fileName: string
  origin: 'import' | 'recording' | 'video'
  createdAt: number
  duration: number
  original: Blob
  cleaned?: Blob
  strength?: Strength
  transcript?: Transcript
  translation?: Translation
  notes?: Translation
}

interface Store {
  ready: boolean
  sessions: Session[]
  current: Session | null
  create: (input: Pick<Session, 'name' | 'fileName' | 'origin' | 'duration' | 'original'>) => Session
  update: (patch: Partial<Session>) => void
  open: (id: string) => void
  close: () => void
  remove: (id: string) => void
  removeAll: () => void
}

const db = createStore('clearvoice', 'sessions')
const CURRENT_KEY = 'clearvoice.current'
const Ctx = createContext<Store | null>(null)

function persist(session: Session) {
  set(session.id, session, db).catch(() => {
    /* stockage indisponible (navigation privée) : la séance reste en mémoire */
  })
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [sessions, setSessions] = useState<Session[]>([])
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions

  useEffect(() => {
    values<Session>(db)
      .then((stored) => {
        setSessions((mem) => {
          const ids = new Set(mem.map((s) => s.id))
          return [...mem, ...stored.filter((s) => !ids.has(s.id))].sort((a, b) => b.createdAt - a.createdAt)
        })
        const saved = localStorage.getItem(CURRENT_KEY)
        if (saved && stored.some((s) => s.id === saved)) setCurrentId((id) => id ?? saved)
      })
      .catch(() => {})
      .finally(() => setReady(true))
  }, [])

  const select = useCallback((id: string | null) => {
    setCurrentId(id)
    try {
      if (id) localStorage.setItem(CURRENT_KEY, id)
      else localStorage.removeItem(CURRENT_KEY)
    } catch {
      /* ignoré */
    }
  }, [])

  const create = useCallback<Store['create']>(
    (input) => {
      const session: Session = { ...input, id: crypto.randomUUID(), createdAt: Date.now() }
      setSessions((list) => [session, ...list])
      persist(session)
      select(session.id)
      return session
    },
    [select],
  )

  const update = useCallback<Store['update']>(
    (patch) => {
      if (!currentId) return
      setSessions((list) =>
        list.map((s) => {
          if (s.id !== currentId) return s
          const next = { ...s, ...patch }
          persist(next)
          return next
        }),
      )
    },
    [currentId],
  )

  const remove = useCallback<Store['remove']>(
    (id) => {
      setSessions((list) => list.filter((s) => s.id !== id))
      del(id, db).catch(() => {})
      if (id === currentId) select(null)
    },
    [currentId, select],
  )

  const removeAll = useCallback(() => {
    setSessions([])
    clear(db).catch(() => {})
    select(null)
  }, [select])

  const value = useMemo<Store>(
    () => ({
      ready,
      sessions,
      current: sessions.find((s) => s.id === currentId) ?? null,
      create,
      update,
      open: select,
      close: () => select(null),
      remove,
      removeAll,
    }),
    [ready, sessions, currentId, create, update, select, remove, removeAll],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSessions(): Store {
  const store = useContext(Ctx)
  if (!store) throw new Error('SessionProvider manquant')
  return store
}

/** URL temporaire pour lire un Blob, libérée automatiquement. */
export function useObjectUrl(blob: Blob | undefined | null): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) {
      setUrl(undefined)
      return
    }
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}
