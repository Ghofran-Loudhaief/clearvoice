// Pourcentage d'avancement affiché à l'utilisateur.
//
// Les étapes terminées (`done` sur `total`) sont réelles : elles viennent du serveur.
// À l'intérieur d'une étape, Gemini ne dit pas où il en est : on avance alors selon
// le temps écoulé, sans jamais atteindre la fin de l'étape avant qu'elle soit finie.
import { useEffect, useRef, useState } from 'react'

export function useProgress({
  active,
  done,
  total,
  from = 0,
  to = 100,
  stepSeconds,
}: {
  active: boolean
  done: number
  total: number
  from?: number
  to?: number
  /** Durée habituelle d'une étape, en secondes. */
  stepSeconds: number
}): number {
  const [percent, setPercent] = useState(from)
  const stepStart = useRef(performance.now())

  useEffect(() => {
    stepStart.current = performance.now()
  }, [done, active])

  useEffect(() => {
    if (!active) {
      setPercent(from)
      return
    }
    const tick = () => {
      const steps = Math.max(1, total)
      const span = (to - from) / steps
      const elapsed = (performance.now() - stepStart.current) / 1000
      const inside = done >= steps ? 0 : 0.92 * (1 - Math.exp(-elapsed / stepSeconds))
      setPercent(Math.min(to, Math.floor(from + span * (Math.min(done, steps) + inside))))
    }
    tick()
    const id = window.setInterval(tick, 250)
    return () => window.clearInterval(id)
  }, [active, done, total, from, to, stepSeconds])

  return percent
}
