import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'

// ---------------------------------------------------------------------------
// Status bar: all feedback goes here (no toasts).
// ---------------------------------------------------------------------------

export interface StatusApi {
  busy: boolean
  message: string
  say(message: string): void
  /** Run an action with "Working..." in the status bar; failures are reported there too. */
  run<T>(label: string, action: () => Promise<T>, done?: string): Promise<T | undefined>
}

export const StatusContext = createContext<StatusApi | null>(null)

export function useStatus() {
  const ctx = useContext(StatusContext)
  if (!ctx) throw new Error('useStatus outside StatusContext')
  return ctx
}

export function useStatusState(initial: string): StatusApi {
  const [busy, setBusy] = useState(false)
  const [message, say] = useState(initial)
  const run = useCallback(async <T>(label: string, action: () => Promise<T>, done?: string) => {
    setBusy(true)
    say(label + '...')
    try {
      const result = await action()
      say(done ?? 'Done')
      return result
    } catch (err) {
      say('Error: ' + (err instanceof Error ? err.message : String(err)))
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, message, say, run }
}

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

export function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const loadRef = useRef(load)
  useLayoutEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    let live = true
    loadRef.current().then(
      (d) => {
        if (!live) return
        setData(d)
        setError(null)
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      live = false
    }
  }, [...deps, version])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { data, error, reload }
}

/**
 * Call `fn` every `ms` while the browser tab is visible, and once right away when
 * the tab becomes visible again. Hidden tabs don't poll.
 */
export function usePolling(fn: () => void, ms: number) {
  const ref = useRef(fn)
  useLayoutEffect(() => {
    ref.current = fn
  })
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') ref.current()
    }
    const t = setInterval(tick, ms)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [ms])
}

/** Current time, re-rendering every `ms`. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/**
 * Keyboard shortcuts for primary actions. Ignored while typing in a field or
 * while a dialog is open (pass `enabled = false`).
 */
export function useHotkeys(keys: Record<string, () => void>, enabled = true) {
  const ref = useRef(keys)
  useLayoutEffect(() => {
    ref.current = keys
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]')) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const fn = ref.current[e.key] ?? ref.current[e.key.toLowerCase()]
      if (fn) {
        e.preventDefault()
        fn()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}

/** True while the viewport matches a media query (e.g. phone width). */
export function useMedia(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatch(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return match
}
