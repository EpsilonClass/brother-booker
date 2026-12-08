import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { DAY, HOUR, MINUTE, overlaps } from '../lib/time'
import type { UserAvailability } from '../lib/types'

const STEP = 30 * MINUTE

/**
 * Soonest half-hour a brother is free within the window, or null.
 * Temporary: the server should return `next_free` on progress items; until then the client
 * asks for each brother's availability (one small request each).
 */
export function nextFree(avail: UserAvailability, now: number): number | null {
  const blocks = [...avail.blocks].sort((a, b) => a.period.start.localeCompare(b.period.start))
  for (const b of blocks) {
    const end = new Date(b.period.end).getTime()
    let s = Math.max(Math.ceil(new Date(b.period.start).getTime() / STEP) * STEP, Math.ceil((now + 30 * MINUTE) / STEP) * STEP)
    for (; s + STEP <= end; s += STEP) {
      const slot = { start: new Date(s).toISOString(), end: new Date(s + STEP).toISOString() }
      if (!avail.busy.some((x) => overlaps(x, slot))) return s
    }
  }
  return null
}

/** Map of brother id to next free time (ms), null when none this week, 'error' when the check failed, undefined while loading. */
export type Free = number | null | 'error'

export function useNextFree(ids: string[]) {
  const [free, setFree] = useState<Record<string, Free>>({})
  const asked = useRef(new Set<string>())
  const key = ids.join(',')
  useEffect(() => {
    const now = Date.now()
    for (const id of key ? key.split(',') : []) {
      if (asked.current.has(id)) continue // only ask about brothers we haven't asked about yet
      asked.current.add(id)
      api.userAvailability(id, new Date(now).toISOString(), new Date(now + 7 * DAY + HOUR).toISOString()).then(
        (a) => setFree((f) => ({ ...f, [id]: nextFree(a, now) })),
        () => {
          asked.current.delete(id)
          setFree((f) => ({ ...f, [id]: 'error' }))
        },
      )
    }
  }, [key])
  return free
}
