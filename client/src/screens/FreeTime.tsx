import { useEffect, useMemo, useState } from 'react'
import { useAsync, useMedia, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { AvailabilityBlock, Booking, TimeRange } from '../lib/types'
import {
  DAY,
  HOUR,
  MINUTE,
  addDays,
  formatClock,
  formatDay,
  formatShortDay,
  formatSpan,
  formatTime,
  overlaps,
  startOfDay,
  startOfWeek,
} from '../lib/time'
import { Button, Dialog } from '../ui/controls'
import { ChevronIcon } from '../ui/icons'
import { useTooltip } from '../ui/useTooltip'
import { WeekGrid } from './shared'
import { hoursText, weekFreeMs } from './util'

// Free time is set per date (not a weekly repeat). Two views of the same data:
// a list with one bar per day, and a drag-to-paint week grid.

const FIRST_HOUR = 8
const ROWS = (24 - FIRST_HOUR) * 2
const SLOT = 30 * MINUTE
const AXIS = (24 - FIRST_HOUR) * HOUR
const VIEW_KEY = 'bb-free-view'

const ms = (x: string) => new Date(x).getTime()
const isOpen = (b: Booking) => b.status === 'pending' || b.status === 'confirmed'

/** "3 PM to 8 PM", or compact "12-3 PM" when a day has several blocks. */
function rangeText(ranges: [number, number][]) {
  if (ranges.length === 1) return `${formatClock(ranges[0][0])} to ${formatClock(ranges[0][1])}`
  return ranges
    .map(([a, b]) => {
      const ca = formatClock(a)
      const cb = formatClock(b)
      return ca.slice(-2) === cb.slice(-2) ? `${ca.replace(/ [AP]M$/, '')}-${cb}` : `${ca}-${cb}`
    })
    .join(', ')
}

interface Paint {
  day: number
  from: number
  to: number
  mode: 'add' | 'remove'
}

export function FreeTime({ bookings, now }: { bookings: Booking[]; now: number }) {
  const status = useStatus()
  const tip = useTooltip()
  const phone = useMedia('(max-width: 720px)')
  const [saved, setSaved] = useState<'list' | 'grid'>(() => (localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'))
  // A phone has no room for the drag grid, so it always gets the list.
  const view = phone ? 'list' : saved
  const [weekOffset, setWeekOffset] = useState(0)
  const [openDay, setOpenDay] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [paint, setPaint] = useState<Paint | null>(null)

  const thisWeek = startOfWeek(new Date(now)).getTime()
  const weekStart = useMemo(() => addDays(new Date(thisWeek), weekOffset * 7), [thisWeek, weekOffset])
  const weekEnd = addDays(weekStart, 7)
  const avail = useAsync(() => api.myAvailability(weekStart.toISOString(), weekEnd.toISOString()), [weekStart.getTime()])
  const blocks = useMemo(() => avail.data ?? [], [avail.data])
  const days = useMemo(() => Array.from({ length: 7 }, (_, d) => addDays(weekStart, d)), [weekStart])

  const slotAt = (day: number, row: number): TimeRange => {
    const s = addDays(weekStart, day).getTime() + FIRST_HOUR * HOUR + row * SLOT
    return { start: new Date(s).toISOString(), end: new Date(s + SLOT).toISOString() }
  }
  const blockAt = (r: TimeRange) => blocks.find((b) => b.period.start <= r.start && b.period.end >= r.end)
  const bookingAt = (r: TimeRange) => bookings.find((b) => isOpen(b) && b.slot && overlaps(b.slot, r))

  /** Add or remove [from, to). Reads the week's current blocks first, so a quick second change never uses stale data. */
  async function change(mode: 'add' | 'remove', from: number, to: number) {
    // Never write into the past.
    const s = Math.max(from, Math.ceil(Date.now() / SLOT) * SLOT)
    const e = to
    if (s >= e) return
    const range = { start: new Date(s).toISOString(), end: new Date(e).toISOString() }
    const label = `${formatDay(range.start)}, ${formatSpan(range)}`
    if (mode === 'remove' && bookings.some((b) => isOpen(b) && b.slot && overlaps(b.slot, range))) {
      status.say('Cancel or move the interview first to remove this free time')
      return
    }
    const ws = startOfWeek(new Date(s))
    await status.run(
      mode === 'add' ? 'Adding free time' : 'Removing free time',
      async () => {
        const current = await api.myAvailability(ws.toISOString(), addDays(ws, 7).toISOString())
        return mode === 'add' ? addRange(current, s, e) : removeRange(current, s, e)
      },
      mode === 'add' ? `Free ${label}` : `Removed ${label}`,
    )
    avail.reload()
  }
  const apply = (p: Paint) => {
    const lo = Math.min(p.from, p.to)
    const hi = Math.max(p.from, p.to)
    return change(p.mode, ms(slotAt(p.day, lo).start), ms(slotAt(p.day, hi).end))
  }

  // Finish a drag anywhere on the page.
  useEffect(() => {
    if (!paint) return
    const up = () => {
      setPaint(null)
      void apply(paint)
    }
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  })
  const inPaint = (day: number, row: number) =>
    paint && paint.day === day && row >= Math.min(paint.from, paint.to) && row <= Math.max(paint.from, paint.to)

  const freeMs = weekFreeMs(blocks, weekStart)
  const label = weekOffset === 0 ? 'This week' : `${formatShortDay(weekStart)} - ${formatShortDay(addDays(weekStart, 6))}`

  return (
    <div onMouseLeave={tip.hide}>
      <div className="head-row top">
        <h1 className="m">
          {freeMs === 0 ? 'No free time' : hoursText(freeMs)}
          <br />
          <em>{freeMs === 0 ? 'this week.' : 'free this week.'}</em>
        </h1>
        <div className="head-tools">
          {!phone && (
            <div className="seg" role="group" aria-label="View">
              <button
                type="button"
                aria-pressed={view === 'list'}
                onClick={() => {
                  setSaved('list')
                  localStorage.setItem(VIEW_KEY, 'list')
                }}
              >
                List
              </button>
              <button
                type="button"
                aria-pressed={view === 'grid'}
                onClick={() => {
                  setSaved('grid')
                  localStorage.setItem(VIEW_KEY, 'grid')
                }}
              >
                Week grid
              </button>
            </div>
          )}
          <Button primary onClick={() => setAdding(true)}>
            Add free time
          </Button>
        </div>
      </div>

      <p className="lede" style={{ marginTop: 14 }}>
        {view === 'grid' ? (
          <>
            Drag down a day to add free time. Drag over <b className="g">green</b> to remove it. <b className="a">Amber</b> is a
            request waiting for your answer. <b className="n">Navy</b> is a confirmed interview.
          </>
        ) : (
          'Pledges can only book inside these times. Free time is set for each date.'
        )}
      </p>

      <div className="row" style={{ margin: '22px 0 12px' }}>
        <Button ghost size="small" disabled={weekOffset <= 0} onClick={() => setWeekOffset((n) => n - 1)} aria-label="Previous week">
          <ChevronIcon dir="left" />
        </Button>
        <span style={{ minWidth: 130, textAlign: 'center', fontWeight: 600 }}>{label}</span>
        <Button ghost size="small" disabled={weekOffset >= 5} onClick={() => setWeekOffset((n) => n + 1)} aria-label="Next week">
          <ChevronIcon dir="right" />
        </Button>
        {weekOffset !== 0 && (
          <Button ghost size="small" onClick={() => setWeekOffset(0)}>
            Today
          </Button>
        )}
      </div>

      {view === 'list' ? (
        <div className="freelist">
          <div className="axis" aria-hidden="true">
            <span />
            <div>
              {[8, 12, 16, 20].map((h) => (
                <span key={h} style={{ left: `${((h - FIRST_HOUR) / 16) * 100}%` }}>
                  {formatClock(new Date(2000, 0, 1, h))}
                </span>
              ))}
            </div>
            <span />
            <span />
          </div>
          {days.map((d, i) => {
            const d0 = d.getTime()
            const d1 = addDays(d, 1).getTime()
            const past = d1 <= now
            const ranges = blocks
              .map((b): [number, number] => [Math.max(ms(b.period.start), d0), Math.min(ms(b.period.end), d1)])
              .filter(([a, b]) => b > a)
              .sort((x, y) => x[0] - y[0])
            const todays = bookings.filter((b) => isOpen(b) && b.slot && ms(b.slot.start) >= d0 && ms(b.slot.start) < d1)
            const pos = (t: number) => `${Math.max(0, ((t - d0 - FIRST_HOUR * HOUR) / AXIS) * 100)}%`
            const wide = (a: number, b: number) =>
              `${Math.max(0, ((Math.min(b, d1) - Math.max(a, d0 + FIRST_HOUR * HOUR)) / AXIS) * 100)}%`
            const isToday = startOfDay(new Date(now)).getTime() === d0
            return (
              <div key={d0}>
                <div className={`day ${past ? 'past' : ''} ${!ranges.length ? 'off' : ''}`}>
                  <div>
                    <b>{d.toLocaleDateString('en-US', { weekday: 'short' })}{isToday ? ' · today' : ''}</b>
                    <small className="small">{d.getMonth() + 1}/{d.getDate()}</small>
                  </div>
                  <div className="track" aria-hidden="true">
                    {ranges.map(([a, b]) => (
                      <i key={a} className="f" style={{ left: pos(a), width: wide(a, b) }} />
                    ))}
                    {todays.map((b) => (
                      <i key={b.id} className={b.status === 'confirmed' ? 'bk' : 'rq'} style={{ left: pos(ms(b.slot!.start)), width: wide(ms(b.slot!.start), ms(b.slot!.end)) }} />
                    ))}
                  </div>
                  <div className="txt">
                    {past ? 'Passed' : ranges.length ? rangeText(ranges) : 'Not free'}
                    {todays.map((b) => (
                      <small key={b.id} className="small">
                        {b.status === 'confirmed' ? 'Interview' : 'Request'}: {b.pledge?.full_name.split(' ')[0]}, {formatClock(b.slot!.start)}
                      </small>
                    ))}
                  </div>
                  {!past ? (
                    <button
                      type="button"
                      className="link"
                      aria-expanded={openDay === i}
                      onClick={() => setOpenDay(openDay === i ? null : i)}
                    >
                      {openDay === i ? 'Close' : 'Change'}
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
                {openDay === i && (
                  <div className="daylist">
                    <p className="small" style={{ margin: '12px 0 6px' }}>
                      Select a half hour to mark it free. Select it again to remove it.
                    </p>
                    {Array.from({ length: ROWS }, (_, row) => {
                      const r = slotAt(i, row)
                      const slotPast = ms(r.end) <= now
                      const booking = bookingAt(r)
                      const free = !!blockAt(r)
                      const text = booking
                        ? `${booking.status === 'confirmed' ? 'Interview' : 'Request'}: ${booking.pledge?.full_name}`
                        : free
                          ? 'Free'
                          : ''
                      return (
                        <div className="slot-row" key={row}>
                          <span className="time">{formatTime(r.start)}</span>
                          <button
                            type="button"
                            className={`cell ${booking ? (booking.status === 'confirmed' ? 'booked' : 'requested') : free ? 'free' : ''}`}
                            disabled={slotPast || !!booking || status.busy}
                            aria-pressed={free}
                            aria-label={`${formatTime(r.start)}, ${text || 'not free'}`}
                            onClick={() => void change(free ? 'remove' : 'add', ms(r.start), ms(r.end))}
                          >
                            {text}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <WeekGrid
          days={days}
          rows={ROWS}
          firstMinute={FIRST_HOUR * 60}
          stepMin={30}
          today={new Date(now).toDateString()}
          cell={(day, row) => {
            const r = slotAt(day, row)
            const isPast = ms(r.end) <= now
            const booking = bookingAt(r)
            const free = !!blockAt(r)
            const painting = inPaint(day, row)
            const state = painting
              ? paint!.mode === 'add'
                ? 'free'
                : ''
              : booking
                ? booking.status === 'confirmed'
                  ? 'booked'
                  : 'requested'
                : free
                  ? 'free'
                  : ''
            const text = booking
              ? `${formatClock(r.start)}  ${booking.status === 'confirmed' ? 'Interview' : 'Request'}: ${booking.pledge?.full_name}`
              : `${formatClock(r.start)}  ${free ? 'Free' : 'Not free'}`
            return {
              className: `${state} ${isPast ? 'past' : 'clickable'}`,
              onMouseDown: (e) => {
                if (isPast || booking || e.button !== 0) return
                e.preventDefault()
                setPaint({ day, from: row, to: row, mode: free ? 'remove' : 'add' })
              },
              onMouseEnter: () => paint && paint.day === day && !isPast && !booking && setPaint({ ...paint, to: row }),
              ...tip.bind(`${formatDay(r.start)}\n${text}`),
            }
          }}
        />
      )}
      {tip.node}

      {adding && (
        <AddFreeTime
          now={now}
          onClose={() => setAdding(false)}
          onAdd={async (s, e) => {
            setAdding(false)
            await change('add', s, e)
            // Jump to the week that was just changed.
            const w = Math.round((startOfWeek(new Date(s)).getTime() - thisWeek) / (7 * DAY))
            if (w >= 0 && w <= 5) setWeekOffset(w)
          }}
        />
      )}
    </div>
  )
}

/** A form for the keyboard and for phones: pick a day and a start and end time. */
function AddFreeTime({ now, onAdd, onClose }: { now: number; onAdd: (s: number, e: number) => void; onClose: () => void }) {
  const today = startOfDay(new Date(now))
  const options = Array.from({ length: 14 }, (_, d) => addDays(today, d))
  const times = Array.from({ length: ROWS + 1 }, (_, k) => FIRST_HOUR * HOUR + k * SLOT) // 8 AM .. midnight
  const [day, setDay] = useState(0)
  const [from, setFrom] = useState(16 * HOUR)
  const [to, setTo] = useState(19 * HOUR)
  const base = options[day].getTime()
  const bad = to <= from ? 'End time must be after the start time.' : base + to <= now ? 'That time has passed.' : null
  const clock = (t: number) => formatClock(new Date(2000, 0, 1, 0, 0).getTime() + t)

  return (
    <Dialog title="Add free time" onClose={onClose} width={440}>
      <div>
        <label className="label" htmlFor="ft-day">
          Day
        </label>
        <select id="ft-day" className="field" value={day} onChange={(e) => setDay(Number(e.target.value))}>
          {options.map((d, i) => (
            <option key={i} value={i}>
              {formatDay(d)}
              {i === 0 ? ' (today)' : ''}
            </option>
          ))}
        </select>
      </div>
      <div className="row" style={{ gap: 16 }}>
        <div style={{ flex: 1 }}>
          <label className="label" htmlFor="ft-from">
            From
          </label>
          <select id="ft-from" className="field" value={from} onChange={(e) => setFrom(Number(e.target.value))}>
            {times.slice(0, -1).map((t) => (
              <option key={t} value={t}>
                {clock(t)}
              </option>
            ))}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label className="label" htmlFor="ft-to">
            To
          </label>
          <select id="ft-to" className="field" value={to} onChange={(e) => setTo(Number(e.target.value))}>
            {times.slice(1).map((t) => (
              <option key={t} value={t}>
                {t === 24 * HOUR ? '12 AM' : clock(t)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {bad && <div className="error-text">{bad}</div>}
      <div className="dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={!!bad} onClick={() => onAdd(base + from, base + to)}>
          Add free time
        </Button>
      </div>
    </Dialog>
  )
}

/** Add [s, e), merging with any block it overlaps or touches (bookings must fit inside one block). */
async function addRange(blocks: AvailabilityBlock[], s: number, e: number) {
  const touching = blocks.filter((b) => ms(b.period.start) <= e && ms(b.period.end) >= s)
  const start = Math.min(s, ...touching.map((b) => ms(b.period.start)))
  const end = Math.max(e, ...touching.map((b) => ms(b.period.end)))
  for (const b of touching) await api.deleteAvailability(b.id)
  try {
    await api.addAvailability(new Date(start).toISOString(), new Date(end).toISOString())
  } catch (err) {
    // Don't lose the free time that was already there.
    for (const b of touching) await api.addAvailability(b.period.start, b.period.end).catch(() => undefined)
    throw err
  }
}

/** Remove [s, e), splitting any block it cuts through. */
async function removeRange(blocks: AvailabilityBlock[], s: number, e: number) {
  for (const b of blocks.filter((b) => ms(b.period.start) < e && ms(b.period.end) > s)) {
    await api.deleteAvailability(b.id)
    const bs = ms(b.period.start)
    const be = ms(b.period.end)
    try {
      if (bs < s) await api.addAvailability(b.period.start, new Date(s).toISOString())
      if (be > e) await api.addAvailability(new Date(e).toISOString(), b.period.end)
    } catch (err) {
      await api.addAvailability(b.period.start, b.period.end).catch(() => undefined)
      throw err
    }
  }
}
