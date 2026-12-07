import { useMemo, useState } from 'react'
import { useAsync, useStatus } from '../app/hooks'
import { api, errorMessage } from '../lib/api'
import type { Booking, TimeRange, UserAvailability } from '../lib/types'
import { DAY, MINUTE, addDays, formatDay, formatTime, overlaps, startOfDay, startOfWeek } from '../lib/time'
import { Button, Dialog } from '../ui/controls'
import { ChevronIcon } from '../ui/icons'
import { WeekGrid } from './shared'

const STEP = 30 * MINUTE
const HORIZON = 14 * DAY
const LENGTHS = [30, 45, 60]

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
  const [location, setLocation] = useState(rescheduling?.location ?? '')
  const [start, setStart] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const avail = useAsync(async () => {
    if (freeform || !brotherId) return null
    const a = await api.userAvailability(
      brotherId,
      new Date(now).toISOString(),
      new Date(now + HORIZON).toISOString(),
    )
    // The booking being moved frees its own slot.
    const old = rescheduling?.slot
    return old ? { ...a, busy: a.busy.filter((b) => !(b.start === old.start && b.end === old.end)) } : a
  }, [brotherId])

  const starts = useMemo(
    () => candidates(avail.data, freeform, lengthMin, myBusy, now),
    [avail.data, freeform, lengthMin, myBusy, now],
  )

  const startSet = useMemo(() => new Set(starts), [starts])
  const time = start !== null && startSet.has(start) ? start : null

  // Weeks shown in the grid: the one containing now, and the next one (the 14-day horizon).
  const [week, setWeek] = useState(0)
  const weekStart = addDays(startOfWeek(new Date(now)), week * 7)
  const days = Array.from({ length: 7 }, (_, d) => addDays(weekStart, d))
  // Rows: whole hours spanning every open start (both weeks, so the grid doesn't jump), 9 AM - 9 PM if none.
  const minutesOf = (t: number) => (t - startOfDay(new Date(t)).getTime()) / MINUTE
  const firstHour = starts.length ? Math.floor(Math.min(...starts.map(minutesOf)) / 60) : 9
  const lastHour = starts.length ? Math.ceil((Math.max(...starts.map(minutesOf)) + 30) / 60) : 21
  const rows = (lastHour - firstHour) * 2
  const slotStart = (day: number, row: number) => days[day].getTime() + firstHour * 60 * MINUTE + row * STEP

  const loading = !freeform && !!brotherId && avail.data === null && !avail.error
  const brotherName =
    mode.kind === 'book' ? mode.brothers.find((b) => b.id === brotherId)?.full_name : rescheduling?.brother?.full_name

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
      const who = mode.kind === 'book' ? mode.brothers.find((x) => x.id === brotherId)?.full_name : null
      status.say(
        rescheduling
          ? `Rescheduled to ${formatDay(body.start)}, ${formatTime(body.start)}`
          : `Requested interview with ${who ?? 'brother'}, ${formatDay(body.start)}, ${formatTime(body.start)}`,
      )
      onDone(b)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  const other = rescheduling ? (freeform ? rescheduling.pledge : rescheduling.brother) : null
  const first = (brotherName ?? 'Brother').split(' ')[0]

  return (
    <Dialog title={rescheduling ? 'Reschedule interview' : 'Book a brother'} onClose={onClose} width={720}>
      <div className="row" style={{ gap: 16, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <label className="label" htmlFor="sd-brother">
            {freeform ? 'Pledge' : 'Brother'}
          </label>
          {mode.kind === 'book' ? (
            <select
              id="sd-brother"
              className="field sm"
              value={brotherId}
              onChange={(e) => {
                setBrotherId(e.target.value)
                setStart(null)
              }}
            >
              {mode.brothers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.full_name}
                </option>
              ))}
            </select>
          ) : (
            <div style={{ height: 36, display: 'flex', alignItems: 'center' }}>{other?.full_name}</div>
          )}
        </div>
        <div style={{ width: 140 }}>
          <label className="label" htmlFor="sd-length">
            Length
          </label>
          <select
            id="sd-length"
            className="field sm"
            value={lengthMin}
            onChange={(e) => setLengthMin(Number(e.target.value))}
          >
            {LENGTHS.map((m) => (
              <option key={m} value={m}>
                {m} minutes
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <h3>{freeform ? 'Pick a new time' : `${first}'s Availability`}</h3>
        <p className="muted small" style={{ marginTop: 4 }}>
          {loading
            ? 'Loading...'
            : starts.length
              ? 'Shaded timeslots indicate availability. Click one to choose it.'
              : 'No open times in the next two weeks.'}
        </p>
      </div>

      <div className="row">
        <Button ghost size="small" disabled={week === 0} onClick={() => setWeek(0)} aria-label="This week">
          <ChevronIcon dir="left" />
        </Button>
        <span style={{ minWidth: 100, textAlign: 'center', fontWeight: 500 }}>{week === 0 ? 'This week' : 'Next week'}</span>
        <Button ghost size="small" disabled={week === 1} onClick={() => setWeek(1)} aria-label="Next week">
          <ChevronIcon dir="right" />
        </Button>
      </div>

      <div style={{ maxHeight: 340, overflowY: 'auto', paddingTop: 6 }}>
        <WeekGrid
          days={days}
          rows={rows}
          firstMinute={firstHour * 60}
          stepMin={30}
          today={new Date(now).toDateString()}
          cell={(day, row) => {
            const s = slotStart(day, row)
            const open = startSet.has(s)
            const picked = time !== null && s >= time && s < time + lengthMin * MINUTE
            return {
              className: picked ? 'selected' : open ? 'free clickable' : s < now ? 'past' : '',
              title: open ? `${formatDay(new Date(s))}, ${formatTime(new Date(s))}` : undefined,
              onClick: open ? () => setStart(s) : undefined,
            }
          }}
        />
      </div>

      <div className="row" style={{ gap: 16, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <label className="label" htmlFor="sd-loc">
            Location
          </label>
          <input
            id="sd-loc"
            className="field"
            style={{ height: 40 }}
            maxLength={200}
            placeholder="e.g. Snell Library"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </div>
        <div style={{ width: 240, paddingBottom: 10 }} className={time === null ? 'muted' : ''}>
          {time === null
            ? 'No time chosen'
            : `${formatDay(new Date(time))}, ${formatTime(new Date(time))}`}
        </div>
      </div>

      {(error || avail.error) && <div className="error-text">{error ?? avail.error}</div>}

      <div className="dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button primary onClick={submit} disabled={saving || time === null || !location.trim()}>
          {rescheduling ? 'Reschedule' : 'Request interview'}
        </Button>
      </div>
    </Dialog>
  )
}
