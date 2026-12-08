import { HOUR, addDays } from '../lib/time'
import type { AvailabilityBlock, MemberRole } from '../lib/types'

export const roleLabel = (r: MemberRole) => (r === 'pledge' ? 'Pledge' : 'Brother')

/** "10/25 at 6:00 PM" */
export function shortWhen(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${d.getMonth() + 1}/${d.getDate()} at ${time}`
}

/** "17 hours", "8.5 hours", "1 hour". Free time is set in half hours. */
export function hoursText(totalMs: number) {
  const h = Math.round((totalMs / HOUR) * 2) / 2
  return `${h} ${h === 1 ? 'hour' : 'hours'}`
}

/** Free time inside the week starting at `weekStart`. */
export function weekFreeMs(blocks: AvailabilityBlock[], weekStart: Date) {
  const lo = weekStart.getTime()
  const hi = addDays(weekStart, 7).getTime()
  const ms = (x: string) => new Date(x).getTime()
  return blocks.reduce((t, b) => t + Math.max(0, Math.min(ms(b.period.end), hi) - Math.max(ms(b.period.start), lo)), 0)
}
