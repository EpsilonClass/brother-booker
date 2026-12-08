/**
 * Date helpers. Everything is shown in the browser's local time (the chapter is in Boston).
 * Interview times in demo mode are generated relative to "now", so they can look odd (1 AM)
 * if you open the demo at midnight; demo.ts keeps them between 10 AM and 8 PM.
 */

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', opts)
const timeFmt = fmt({ hour: 'numeric', minute: '2-digit' })
const dayFmt = fmt({ weekday: 'short', month: 'short', day: 'numeric' })
const shortDayFmt = fmt({ month: 'short', day: 'numeric' })

/** "7:30 PM" */
export const formatTime = (d: Date | string) => timeFmt.format(new Date(d))
/** "Thu, Dec 10" */
export const formatDay = (d: Date | string) => dayFmt.format(new Date(d))
/** "Dec 10" */
export const formatShortDay = (d: Date | string) => shortDayFmt.format(new Date(d))
/** "Thu, Dec 10, 7:30 PM" */
export const formatWhen = (d: Date | string) => `${formatDay(d)}, ${formatTime(d)}`
/** "7:30 PM - 8:00 PM" */
export const formatSpan = (r: { start: string; end: string }) => `${formatTime(r.start)} - ${formatTime(r.end)}`

/** "Thu 12/10" */
export const formatDayNum = (d: Date | string) => {
  const x = new Date(d)
  return `${x.toLocaleDateString('en-US', { weekday: 'short' })} ${x.getMonth() + 1}/${x.getDate()}`
}
/** "8 PM" or "6:30 PM": drops ":00" so short lines stay short. */
export const formatClock = (d: Date | string | number) => formatTime(new Date(d)).replace(':00', '')
/** "Tue 8 PM" */
export const formatFree = (d: Date | string | number) =>
  `${new Date(d).toLocaleDateString('en-US', { weekday: 'short' })} ${formatClock(d)}`
/** Short name of the viewer's time zone, e.g. "EST". */
export const timeZoneLabel = () =>
  new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')
    ?.value ?? 'your time zone'

/** "in 25 minutes", "in 3 hours", "tomorrow", "in 4 days", "today" (by calendar day). */
export function formatRelative(target: Date | string, now = Date.now()) {
  const t = new Date(target).getTime()
  const diff = t - now
  if (diff <= 0) return 'now'
  if (diff < HOUR) return `in ${Math.max(1, Math.round(diff / MINUTE))} minutes`
  const days = Math.round((startOfDay(new Date(t)).getTime() - startOfDay(new Date(now)).getTime()) / DAY)
  if (days <= 0) return `in ${Math.round(diff / HOUR)} hours`
  if (days === 1) return 'tomorrow'
  return `in ${days} days`
}

/** "1h 30m", "45m", "6h" */
export function formatDuration(ms: number) {
  const total = Math.round(ms / MINUTE)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

/** LCD countdown: "04:13:22" under a day, "2d 04h" beyond. */
export function formatCountdown(ms: number) {
  if (ms <= 0) return '00:00:00'
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  if (d > 0) return `${d}d ${pad(h)}h`
  return `${pad(h)}:${pad(m)}:${pad(s % 60)}`
}

export function startOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

/** Monday 00:00 of the week containing `d`. */
export function startOfWeek(d: Date) {
  const x = startOfDay(d)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}

export function addDays(d: Date, n: number) {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

export const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) =>
  new Date(a.start) < new Date(b.end) && new Date(b.start) < new Date(a.end)
