import { useEffect, useMemo, useRef, useState } from 'react'
import { useAsync, useStatus } from '../app/hooks'
import { api, errorMessage } from '../lib/api'
import type { Booking, TimeRange, UserAvailability } from '../lib/types'
import {
  DAY,
  MINUTE,
  formatClock,
  formatDay,
  formatDayNum,
  formatTime,
  overlaps,
  startOfDay,
  timeZoneLabel,
} from '../lib/time'
import { Button } from '../ui/controls'

const STEP = 30 * MINUTE
const HORIZON = 14 * DAY
const LENGTHS = [30, 45, 60]
const LAST_WHERE = 'bb-last-location'

export type ScheduleMode =
  | { kind: 'book'; brothers: { id: string; full_name: string }[]; brotherId?: string }
  | { kind: 'reschedule'; booking: Booking; byBrother: boolean }

/**
 * Start times that fit. For pledges: inside one of the brother's availability blocks
 * and clear of both people's interviews. For a brother rescheduling: any half hour
 * from 8 AM to midnight clear of their own interviews (the server doesn't check
 * brother-picked times against availability).
 */
function candidates(
  avail: UserAvailability | null,
  freeform: boolean,
  lengthMin: number,
  myBusy: TimeRange[],
  now: number,
) {
  const len = lengthMin * MINUTE
  const out: number[] = []
  const busy = [...myBusy, ...(avail?.busy ?? [])]
  const free = (s: number) =>
    s > now && !busy.some((b) => overlaps(b, { start: new Date(s).toISOString(), end: new Date(s + len).toISOString() }))

  if (freeform) {
    const first = startOfDay(new Date(now)).getTime()
    for (let d = 0; d < 14; d++) {
      for (let h = 8 * 2; h < 24 * 2; h++) {
        const s = first + d * DAY + h * STEP
        if (s + len <= first + (d + 1) * DAY && free(s)) out.push(s)
      }
    }
    return out
  }

  for (const b of avail?.blocks ?? []) {
    const bs = new Date(b.period.start).getTime()
    const be = new Date(b.period.end).getTime()
    for (let s = Math.ceil(bs / STEP) * STEP; s + len <= be; s += STEP) if (free(s)) out.push(s)
  }
  return [...new Set(out)].sort((a, b) => a - b)
}

/**
 * Full-page booking sheet (replaces the old dialog): length, a day, a time chip, where.
 * Used to request an interview (pledge) and to reschedule one (pledge or brother).
 */
export function ScheduleDialog({
  mode,
  myBusy,
  onDone,
  onClose,
}: {
  mode: ScheduleMode
  /** The caller's own pending/confirmed slots (excluding a booking being rescheduled). */
  myBusy: TimeRange[]
  onDone: (b: Booking) => void
  onClose: () => void
}) {
  const status = useStatus()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const [now] = useState(() => Date.now())
  const rescheduling = mode.kind === 'reschedule' ? mode.booking : null
  const freeform = mode.kind === 'reschedule' && mode.byBrother

  const [brotherId, setBrotherId] = useState(
    rescheduling?.brother_id ?? (mode.kind === 'book' ? (mode.brotherId ?? mode.brothers[0]?.id ?? '') : ''),
  )
  const [lengthMin, setLengthMin] = useState(() => {
    const s = rescheduling?.slot
    const m = s ? Math.round((new Date(s.end).getTime() - new Date(s.start).getTime()) / MINUTE) : 30
    return LENGTHS.includes(m) ? m : 30
  })
  // Prefilled so a booking is: pick a day, pick a time, send.
  const [location, setLocation] = useState(() => rescheduling?.location ?? localStorage.getItem(LAST_WHERE) ?? '')
  const [start, setStart] = useState<number | null>(null)
  const [dayStart, setDayStart] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Esc closes the sheet.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const availRaw = useAsync(async () => {
    if (freeform || !brotherId) return null
    const a = await api.userAvailability(brotherId, new Date(now).toISOString(), new Date(now + HORIZON).toISOString())
    // The booking being moved frees its own slot.
    const old = rescheduling?.slot
    return { brotherId, a: old ? { ...a, busy: a.busy.filter((b) => !(b.start === old.start && b.end === old.end)) } : a }
  }, [brotherId])
  // Ignore a previous brother's times while the new brother's are loading.
  const avail = { data: availRaw.data?.brotherId === brotherId ? availRaw.data.a : null, error: availRaw.error }

  const starts = useMemo(
    () => candidates(avail.data, freeform, lengthMin, myBusy, now),
    [avail.data, freeform, lengthMin, myBusy, now],
  )
  const startSet = useMemo(() => new Set(starts), [starts])
  const time = start !== null && startSet.has(start) ? start : null

  // Days that have at least one open time, and the one shown.
  const days = useMemo(() => {
    const first = startOfDay(new Date(now)).getTime()
    return Array.from({ length: 14 }, (_, d) => {
      const t = first + d * DAY
      return { t, count: starts.filter((s) => s >= t && s < t + DAY).length }
    })
  }, [starts, now])
  const day = dayStart !== null && days.some((d) => d.t === dayStart && d.count) ? dayStart : days.find((d) => d.count)?.t
  const chips = day === undefined ? [] : starts.filter((s) => s >= day && s < day + DAY)

  const loading = !freeform && !!brotherId && avail.data === null && !avail.error
  const brotherName =
    mode.kind === 'book' ? mode.brothers.find((b) => b.id === brotherId)?.full_name : rescheduling?.brother?.full_name
  const other = rescheduling ? (freeform ? rescheduling.pledge : rescheduling.brother) : null
  const first = ((rescheduling ? other?.full_name : brotherName) ?? 'them').split(' ')[0]

  async function submit() {
    if (time === null || !location.trim()) return
    const body = {
      start: new Date(time).toISOString(),
      end: new Date(time + lengthMin * MINUTE).toISOString(),
      location: location.trim(),
    }
    setSaving(true)
    setError(null)
    try {
      const b = rescheduling
        ? await api.rescheduleBooking(rescheduling.id, body)
        : await api.createBooking({ ...body, brother_id: brotherId })
      localStorage.setItem(LAST_WHERE, body.location)
      status.say(
        rescheduling
          ? `Moved to ${formatDay(body.start)}, ${formatTime(body.start)}`
          : `Request sent to ${brotherName ?? 'brother'} for ${formatDay(body.start)}, ${formatTime(body.start)}`,
      )
      onDone(b)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={rescheduling ? 'Reschedule interview' : `Book ${first}`}>
      <div className="sheet-top">
        <button type="button" className="link" onClick={onClose}>
          Cancel
        </button>
        <span className="small">Times shown in {timeZoneLabel()}</span>
      </div>
      <div className="sheet-body">
        <div>
          <h1 ref={heading} tabIndex={-1} style={{ outline: 'none' }}>
            {rescheduling ? `Reschedule with ${first}` : `Book ${first}`}
          </h1>
          <p className="lede" style={{ marginTop: 12 }}>
            {rescheduling
              ? `${first} gets an email and can confirm or decline the new time.`
              : `${first} gets an email and can confirm or decline.`}
          </p>
        </div>

        <div role="group" aria-label="Length" className="seg" style={{ alignSelf: 'flex-start' }}>
          {LENGTHS.map((m) => (
            <button key={m} type="button" aria-pressed={lengthMin === m} onClick={() => setLengthMin(m)}>
              {m} min
            </button>
          ))}
        </div>

        {mode.kind === 'book' && mode.brothers.length > 1 && (
          <div style={{ maxWidth: 320 }}>
            <label className="label" htmlFor="sd-brother">
              Change brother
            </label>
            <select
              id="sd-brother"
              className="field"
              value={brotherId}
              onChange={(e) => {
                setBrotherId(e.target.value)
                setStart(null)
                setDayStart(null)
              }}
            >
              {mode.brothers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.full_name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="stack" style={{ gap: 14 }}>
          <h2>{freeform ? 'Pick a new time' : `${first}'s free time`}</h2>
          {loading ? (
            <p className="muted">Loading...</p>
          ) : starts.length === 0 ? (
            <p className="muted">No open times in the next two weeks. Message {first} to ask for one.</p>
          ) : (
            <>
              <div className="days" role="group" aria-label="Day">
                {days.map((d) => (
                  <button
                    key={d.t}
                    type="button"
                    disabled={!d.count}
                    aria-pressed={d.t === day}
                    onClick={() => {
                      setDayStart(d.t)
                      setStart(null)
                    }}
                    aria-label={d.count ? formatDay(new Date(d.t)) : `${formatDay(new Date(d.t))}, no open times`}
                  >
                    {new Date(d.t).toLocaleDateString('en-US', { weekday: 'short' })}
                    <b>{new Date(d.t).getDate()}</b>
                  </button>
                ))}
              </div>
              <div className="chips" role="group" aria-label="Start time">
                {chips.map((s) => (
                  <button key={s} type="button" aria-pressed={s === time} onClick={() => setStart(s)}>
                    {formatClock(s)}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <div style={{ maxWidth: 420 }}>
          <label className="label" htmlFor="sd-loc">
            Where
          </label>
          <input
            id="sd-loc"
            className="field"
            maxLength={200}
            placeholder="e.g. Snell Library, 2nd floor"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </div>

        <p className="signature" aria-live="polite">
          {time === null
            ? 'Pick a time.'
            : `${formatDayNum(new Date(time))} · ${formatClock(time)} to ${formatClock(time + lengthMin * MINUTE)}`}
        </p>

        {(error || avail.error) && <div className="error-text">{error ?? avail.error}</div>}

        <div className="sheet-foot">
          <Button primary onClick={submit} disabled={saving || time === null || !location.trim()}>
            {rescheduling ? `Move to this time` : `Send request to ${first}`}
          </Button>
          <button type="button" className="link" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
