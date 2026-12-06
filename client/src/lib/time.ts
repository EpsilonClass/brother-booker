/** Date helpers. Everything is shown in the browser's local time (the chapter is in Boston). */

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
