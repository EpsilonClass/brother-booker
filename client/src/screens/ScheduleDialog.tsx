import { useMemo, useState } from 'react'
import { useAsync, useStatus } from '../app/hooks'
import { api, errorMessage } from '../lib/api'
import type { Booking, TimeRange, UserAvailability } from '../lib/types'
import { DAY, MINUTE, formatDay, formatTime, overlaps, startOfDay } from '../lib/time'
import { Button, Combo, Dialog, GroupBox } from '../ui/controls'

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
  const [dayKey, setDayKey] = useState<string>('')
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

  const days = useMemo(() => {
    const map = new Map<string, number[]>()
    for (const s of starts) {
      const k = startOfDay(new Date(s)).toISOString()
      map.set(k, [...(map.get(k) ?? []), s])
    }
    return map
  }, [starts])

  // Keep the chosen day/time valid as inputs change.
  const day = days.has(dayKey) ? dayKey : ([...days.keys()][0] ?? '')
  const times = days.get(day) ?? []
  const time = start !== null && times.includes(start) ? start : (times[0] ?? null)
  const loading = !freeform && !!brotherId && avail.data === null && !avail.error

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

  return (
    <Dialog title={rescheduling ? 'Reschedule interview' : 'Book interview'} onClose={onClose} width={500}>
      <GroupBox caption="Interview">
        <div className="form">
          <label htmlFor="sd-brother">{freeform ? 'Pledge' : 'Brother'}</label>
          {mode.kind === 'book' ? (
            <Combo
              id="sd-brother"
              width={300}
              value={brotherId}
              onChange={(e) => {
                setBrotherId(e.target.value)
                setDayKey('')
                setStart(null)
              }}
            >
              {mode.brothers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.full_name}
                </option>
              ))}
            </Combo>
          ) : (
            <span>{other?.full_name}</span>
          )}

          <label htmlFor="sd-length">Length</label>
          <div className="row">
            <Combo id="sd-length" width={90} value={lengthMin} onChange={(e) => setLengthMin(Number(e.target.value))}>
              {LENGTHS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Combo>
            <span>minutes</span>
          </div>
        </div>
      </GroupBox>

      <GroupBox caption="Time">
        <div className="form">
          <label htmlFor="sd-day">Day</label>
          <Combo
            id="sd-day"
            width={300}
            value={day}
            disabled={!days.size}
            onChange={(e) => {
              setDayKey(e.target.value)
              setStart(null)
            }}
          >
            {!days.size && <option value="">{loading ? 'Loading...' : 'No open times'}</option>}
            {[...days.entries()].map(([k, v]) => (
              <option key={k} value={k}>
                {formatDay(k)} ({v.length} open)
              </option>
            ))}
          </Combo>

          <label htmlFor="sd-time">Start</label>
          <Combo
            id="sd-time"
            width={160}
            value={time ?? ''}
            disabled={!times.length}
            onChange={(e) => setStart(Number(e.target.value))}
          >
            {times.map((t) => (
              <option key={t} value={t}>
                {formatTime(new Date(t))}
              </option>
            ))}
          </Combo>
        </div>
      </GroupBox>

      <GroupBox caption="Place">
        <div className="form">
          <label htmlFor="sd-loc">Location</label>
          <input
            id="sd-loc"
            className="field"
            maxLength={200}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            style={{ width: 300 }}
          />
        </div>
      </GroupBox>

      {(error || avail.error) && <div className="error-text">{error ?? avail.error}</div>}

      <div className="row">
        <Button primary onClick={submit} disabled={saving || time === null || !location.trim()}>
          OK
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Dialog>
  )
}
