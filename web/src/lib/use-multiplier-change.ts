import { useEffect, useState } from "react"

const TICK_MS = 10_000
const RELOAD_DELAY_MS = 1_500

export function useMinutesUntil(targetMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [])
  return Math.max(0, Math.ceil((targetMs - now) / 60_000))
}

export function useReloadAtChange(effectiveAtMs: (number | null)[], reload: () => void) {
  const pending = effectiveAtMs.filter((at) => at !== null)
  const next = pending.length > 0 ? Math.min(...pending) : null
  useEffect(() => {
    if (next === null) return
    const delay = next - Date.now()
    if (delay <= 0) return
    const timer = window.setTimeout(reload, delay + RELOAD_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [next, reload])
}
