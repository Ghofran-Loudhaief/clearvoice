import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, SyntheticEvent } from 'react'
import { Pause, Play } from 'lucide-react'
import { formatTime } from '../lib/audio'
import { Segmented, cx } from './ui'

function SeekBar({
  time,
  duration,
  onSeek,
}: {
  time: number
  duration: number
  onSeek: (value: number) => void
}) {
  const pct = duration > 0 ? Math.min(100, (time / duration) * 100) : 0
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <span className="w-10 text-right text-xs tabular-nums text-slate-500">{formatTime(time)}</span>
      <input
        type="range"
        className="seek"
        aria-label="Position de lecture"
        min={0}
        max={duration || 0}
        step={0.01}
        value={Math.min(time, duration || 0)}
        onChange={(event) => onSeek(Number(event.target.value))}
        style={{ '--fill': `${pct}%` } as CSSProperties}
      />
      <span className="w-10 text-xs tabular-nums text-slate-500">{formatTime(duration)}</span>
    </div>
  )
}

function PlayButton({ playing, onClick, disabled }: { playing: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={playing ? 'Mettre en pause' : 'Lire'}
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white shadow-sm transition-colors hover:bg-brand-700 disabled:opacity-40"
    >
      {playing ? <Pause className="size-4 fill-current" aria-hidden /> : <Play className="ml-0.5 size-4 fill-current" aria-hidden />}
    </button>
  )
}

function usableDuration(el: HTMLAudioElement | null, fallback: number): number {
  const d = el?.duration ?? NaN
  return Number.isFinite(d) && d > 0 ? d : fallback
}

/** Lecteur simple pour un seul audio. */
export function AudioPlayer({ src, duration = 0, className }: { src?: string; duration?: number; className?: string }) {
  const ref = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(duration)

  useEffect(() => {
    setPlaying(false)
    setTime(0)
    setLength(duration)
  }, [src, duration])

  const toggle = () => {
    const el = ref.current
    if (!el) return
    if (el.paused) el.play().catch(() => {})
    else el.pause()
  }

  return (
    <div className={cx('flex items-center gap-3', className)}>
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setLength(usableDuration(e.currentTarget, duration))}
      />
      <PlayButton playing={playing} onClick={toggle} disabled={!src} />
      <SeekBar
        time={time}
        duration={length}
        onSeek={(value) => {
          if (ref.current) ref.current.currentTime = value
          setTime(value)
        }}
      />
    </div>
  )
}

type Side = 'original' | 'cleaned'

/**
 * Comparaison avant / après : on bascule d'une version à l'autre
 * sans perdre la position de lecture.
 */
export function ComparePlayer({
  originalSrc,
  cleanedSrc,
  duration = 0,
}: {
  originalSrc?: string
  cleanedSrc?: string
  duration?: number
}) {
  const originalRef = useRef<HTMLAudioElement>(null)
  const cleanedRef = useRef<HTMLAudioElement>(null)
  const [side, setSide] = useState<Side>('cleaned')
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(duration)

  const element = (which: Side) => (which === 'original' ? originalRef.current : cleanedRef.current)

  useEffect(() => {
    setPlaying(false)
    setTime(0)
    setLength(duration)
    setSide('cleaned')
  }, [originalSrc, cleanedSrc, duration])

  const switchTo = (next: Side) => {
    if (next === side) return
    const from = element(side)
    const to = element(next)
    if (from && to) {
      const wasPlaying = !from.paused
      from.pause()
      to.currentTime = Math.min(from.currentTime, usableDuration(to, from.currentTime))
      if (wasPlaying) to.play().catch(() => {})
    }
    setSide(next)
  }

  const toggle = () => {
    const el = element(side)
    if (!el) return
    if (el.paused) el.play().catch(() => {})
    else el.pause()
  }

  const bind = (which: Side) => ({
    preload: 'metadata' as const,
    onPlay: () => which === side && setPlaying(true),
    onPause: () => which === side && setPlaying(false),
    onEnded: () => which === side && setPlaying(false),
    onTimeUpdate: (e: SyntheticEvent<HTMLAudioElement>) => which === side && setTime(e.currentTarget.currentTime),
    onLoadedMetadata: (e: SyntheticEvent<HTMLAudioElement>) => {
      if (which === 'cleaned') setLength(usableDuration(e.currentTarget, duration))
    },
  })

  return (
    <div>
      <audio ref={originalRef} src={originalSrc} {...bind('original')} />
      <audio ref={cleanedRef} src={cleanedSrc} {...bind('cleaned')} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented<Side>
          label="Version à écouter"
          value={side}
          onChange={switchTo}
          options={[
            { value: 'original', label: 'Avant' },
            { value: 'cleaned', label: 'Après' },
          ]}
        />
        <p className="text-sm text-slate-500" aria-live="polite">
          Vous écoutez{' '}
          <span className={cx('font-medium', side === 'cleaned' ? 'text-brand-700' : 'text-slate-800')}>
            {side === 'cleaned' ? 'la voix nettoyée' : 'l’enregistrement original'}
          </span>
        </p>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <PlayButton playing={playing} onClick={toggle} disabled={!cleanedSrc} />
        <SeekBar
          time={time}
          duration={length}
          onSeek={(value) => {
            const el = element(side)
            if (el) el.currentTime = value
            setTime(value)
          }}
        />
      </div>
    </div>
  )
}
