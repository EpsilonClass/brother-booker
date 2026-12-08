import { useEffect, useMemo, useState } from 'react'
import { useAsync, useMedia, useNow, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { AvailabilityBlock, Booking, PledgeClass, Profile, TimeRange } from '../lib/types'
import {
  DAY,
  HOUR,
  MINUTE,
  addDays,
  formatClock,
  formatDay,
  formatDayNum,
  formatDuration,
  formatShortDay,
  formatSpan,
  formatTime,
  overlaps,
  startOfWeek,
} from '../lib/time'
import { Button } from '../ui/controls'
import { ChevronIcon } from '../ui/icons'
import { useTooltip } from '../ui/useTooltip'
import { ScheduleDialog } from './ScheduleDialog'
import { ConfirmDialog, WeekGrid } from './shared'

type DialogState =
  | { kind: 'reschedule'; booking: Booking }
  | { kind: 'cancel'; booking: Booking }
  | { kind: 'decline'; booking: Booking }
  | null

const isOpen = (b: Booking) => b.status === 'pending' || b.status === 'confirmed'
const startMs = (b: Booking) => (b.slot ? new Date(b.slot.start).getTime() : 0)
const endMs = (b: Booking) => (b.slot ? new Date(b.slot.end).getTime() : 0)
const ms = (x: string) => new Date(x).getTime()
const firstName = (p: { full_name: string } | null | undefined) => p?.full_name.split(' ')[0] ?? 'them'

export function BrotherHome({
  me,
  onMessage,
}: {
  me: Profile
  classes: PledgeClass[]
  onMessage: (userId: string) => void
}) {
  const status = useStatus()
  const bookings = useAsync(() => api.bookings(), [me.id])
  const [dialog, setDialog] = useState<DialogState>(null)
  const [editing, setEditing] = useState(false)
  const [showDone, setShowDone] = useState(false)

  const now = useNow(30_000)
  const all = useMemo(() => bookings.data ?? [], [bookings.data])
  const requests = all.filter((b) => b.status === 'pending' && endMs(b) > now).sort((a, b) => startMs(a) - startMs(b))
  const upcoming = all.filter((b) => b.status === 'confirmed').sort((a, b) => startMs(a) - startMs(b))
  const completed = all.filter((b) => b.status === 'completed').sort((a, b) => startMs(b) - startMs(a))

  // Free time for the next two weeks: drives the week summary and the "Outside your free time" flag.
  const weekStart = startOfWeek(new Date(now))
  const avail = useAsync(
    // Three weeks: pledges can book up to 14 days ahead, from any day of this week.
    () => api.myAvailability(weekStart.toISOString(), addDays(weekStart, 21).toISOString()),
    [weekStart.getTime(), bookings.data],
  )
  const blocks = useMemo(() => avail.data ?? [], [avail.data])

  const act = async (label: string, done: string, fn: () => Promise<unknown>) => {
    await status.run(label, fn, done)
    bookings.reload()
  }
  const confirm = (b: Booking) =>
    act('Confirming', `Confirmed ${b.pledge?.full_name}, ${formatDay(b.slot!.start)}`, () => api.confirmBooking(b.id))
  const complete = (b: Booking) =>
    act('Saving', `Marked interview with ${b.pledge?.full_name} done`, () => api.completeBooking(b.id))

  /** Why a request may not work for this brother, in plain words. */
  const flagFor = (b: Booking) => {
    if (!b.slot) return null
    const clash = upcoming.find((u) => u.slot && overlaps(u.slot, b.slot!))
    if (clash) return `Overlaps your interview with ${firstName(clash.pledge)}`
    if (avail.data && !blocks.some((k) => ms(k.period.start) <= ms(b.slot!.start) && ms(k.period.end) >= ms(b.slot!.end)))
      return 'Outside your free time'
    return null
  }

  const weekEnd = addDays(weekStart, 7)
  const clip = (r: TimeRange) =>
    Math.max(0, Math.min(ms(r.end), weekEnd.getTime()) - Math.max(ms(r.start), weekStart.getTime(), now))
  const freeMs = blocks.reduce((t, k) => t + clip(k.period), 0)
  const noFreeTime = avail.data !== null && !blocks.some((k) => ms(k.period.end) > now)
  const days = Array.from({ length: 7 }, (_, d) => addDays(weekStart, d))

  if (editing) {
    return (
      <main className="page">
        <FreeTimeEditor
          bookings={all}
          now={now}
          onBack={() => {
            setEditing(false)
            avail.reload()
          }}
        />
      </main>
    )
  }

  return (
    <>
      <main className="page">
        <div className="split">
          <section>
            <h1>
              {requests.length === 0 && noFreeTime ? (
                <>
                  Add your
                  <br />
                  <em>free time.</em>
                </>
              ) : requests.length === 0 ? (
                <>
                  No requests
                  <br />
                  <em>to answer.</em>
                </>
              ) : (
                <>
                  {requests.length} {requests.length === 1 ? 'request' : 'requests'}
                  <br />
                  <em>to answer.</em>
                </>
              )}
            </h1>
            <p className="lede" style={{ marginTop: 22 }}>
              {requests.length === 0 && noFreeTime
                ? 'Pledges can only book you when you have free time set.'
                : 'Confirming books the time and emails the pledge.'}
            </p>
            {requests.length === 0 && noFreeTime && (
              <Button primary style={{ marginTop: 28 }} onClick={() => setEditing(true)}>
                Add free time
              </Button>
            )}

            <div className="list" style={{ marginTop: 36 }}>
              {requests.map((b) => {
                const flag = flagFor(b)
                const name = b.pledge?.full_name ?? 'Unknown'
                return (
                  <div className="item stacked" key={b.id}>
                    <div>
                      <b style={{ fontWeight: 600, fontSize: 19, display: 'block' }}>{name}</b>
                      <span className="sub">
                        {b.slot && `${formatDayNum(b.slot.start)} · ${formatTime(b.slot.start)}`} · {b.location}
                      </span>
                      {flag && <div className="flag">{flag}</div>}
                    </div>
                    <div className="acts">
                      <Button primary onClick={() => confirm(b)} aria-label={`Confirm ${name}`}>
                        Confirm {firstName(b.pledge)}
                      </Button>
                      <Button onClick={() => setDialog({ kind: 'decline', booking: b })} aria-label={`Decline ${name}`}>
                        Decline
                      </Button>
                      <button type="button" className="link" onClick={() => onMessage(b.pledge_id)}>
                        Message
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <aside>
            <h2>Upcoming</h2>
            <div className="list" style={{ marginTop: 6 }}>
              {upcoming.length === 0 && <div className="empty">No interviews scheduled.</div>}
              {upcoming.map((b) => (
                <div className="item stacked" key={b.id}>
                  <div>
                    <b style={{ fontWeight: 600, display: 'block' }}>{b.pledge?.full_name ?? 'Unknown'}</b>
                    <span className="sub">
                      {b.slot && `${formatDayNum(b.slot.start)} · ${formatTime(b.slot.start)}`} · {b.location}
                    </span>
                    <div className="acts" style={{ marginTop: 8, gap: 20 }}>
                      {startMs(b) <= now && (
                        <button type="button" className="link" onClick={() => complete(b)}>
                          Mark done
                        </button>
                      )}
                      <button type="button" className="link" onClick={() => onMessage(b.pledge_id)}>
                        Message
                      </button>
                      {startMs(b) > now && (
                        <>
                          <button type="button" className="link" onClick={() => setDialog({ kind: 'reschedule', booking: b })}>
                            Reschedule
                          </button>
                          <button type="button" className="link" onClick={() => setDialog({ kind: 'cancel', booking: b })}>
                            Cancel
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {completed.length > 0 && (
              <p className="small" style={{ marginTop: 14 }}>
                <button type="button" className="link" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
                  {showDone ? 'Hide' : 'Show'} {completed.length} done
                </button>
              </p>
            )}
            {showDone && (
              <div className="list">
                {completed.map((b) => (
                  <div className="item done" key={b.id}>
                    <div>
                      <span className="who-name plain">{b.pledge?.full_name ?? 'Unknown'}</span>
                      <div className="sub">{b.slot && formatDayNum(b.slot.start)} · {b.location}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="section">
              <h2>Your free time</h2>
              <div className="week-summary" role="img" aria-label={`${formatDuration(freeMs)} open this week`}>
                {days.map((d) => (
                  <span key={d.getTime()}>
                    <i className={blocks.some((k) => ms(k.period.start) < d.getTime() + DAY && ms(k.period.end) > d.getTime()) ? 'f' : ''} />
                    {d.toLocaleDateString('en-US', { weekday: 'narrow' })}
                  </span>
                ))}
              </div>
              <p className="small">
                {formatDuration(freeMs)} open this week ·{' '}
                <button type="button" className="link" onClick={() => setEditing(true)}>
                  Edit free time
                </button>
              </p>
            </div>
          </aside>
        </div>
      </main>

      {dialog?.kind === 'reschedule' && (
        <ScheduleDialog
          mode={{ kind: 'reschedule', booking: dialog.booking, byBrother: true }}
          myBusy={all.filter((b) => isOpen(b) && b.id !== dialog.booking.id && b.slot).map((b) => b.slot!)}
          onDone={() => bookings.reload()}
          onClose={() => setDialog(null)}
        />
      )}
      {(dialog?.kind === 'cancel' || dialog?.kind === 'decline') && (
        <ConfirmDialog
          title={dialog.kind === 'cancel' ? 'Cancel interview' : 'Decline request'}
          ok={dialog.kind === 'cancel' ? 'Cancel interview' : `Decline ${firstName(dialog.booking.pledge)}`}
          message={
            <>
              {dialog.kind === 'cancel' ? 'Cancel your interview with' : 'Decline the request from'}{' '}
              {dialog.booking.pledge?.full_name} on {formatDay(dialog.booking.slot!.start)},{' '}
              {formatTime(dialog.booking.slot!.start)}?
            </>
          }
          onOk={() =>
            dialog.kind === 'cancel'
              ? act('Cancelling', 'Interview cancelled', () => api.cancelBooking(dialog.booking.id))
              : act('Declining', 'Request declined', () => api.declineBooking(dialog.booking.id))
          }
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Free-time editor. Free time is set per date (not a weekly repeat).
// Desktop: drag down a day to add or remove free time. Phone: tap a half hour.
// ---------------------------------------------------------------------------

const FIRST_HOUR = 8
const ROWS = (24 - FIRST_HOUR) * 2
const SLOT = 30 * MINUTE

interface Paint {
  day: number
  from: number
  to: number
  mode: 'add' | 'remove'
}

function FreeTimeEditor({ bookings, now, onBack }: { bookings: Booking[]; now: number; onBack: () => void }) {
  const status = useStatus()
  const tip = useTooltip()
  const phone = useMedia('(max-width: 720px)')
  // The list view works with a keyboard or a screen reader, so it is offered at every width.
  const [listView, setListView] = useState(false)
  const narrow = phone || listView
  const [weekOffset, setWeekOffset] = useState(0)
  const thisWeek = startOfWeek(new Date(now)).getTime()
  const weekStart = useMemo(() => addDays(new Date(thisWeek), weekOffset * 7), [thisWeek, weekOffset])
  const weekEnd = addDays(weekStart, 7)
  const avail = useAsync(() => api.myAvailability(weekStart.toISOString(), weekEnd.toISOString()), [weekStart.getTime()])
  const blocks = useMemo(() => avail.data ?? [], [avail.data])
  const [paint, setPaint] = useState<Paint | null>(null)
  const [dayIdx, setDayIdx] = useState(() => (weekOffset === 0 ? (new Date(now).getDay() + 6) % 7 : 0))

  const slotAt = (day: number, row: number): TimeRange => {
    const s = addDays(weekStart, day).getTime() + FIRST_HOUR * HOUR + row * SLOT
    return { start: new Date(s).toISOString(), end: new Date(s + SLOT).toISOString() }
  }
  const blockAt = (r: TimeRange) => blocks.find((b) => b.period.start <= r.start && b.period.end >= r.end)
  const bookingAt = (r: TimeRange) => bookings.find((b) => isOpen(b) && b.slot && overlaps(b.slot, r))

  async function change(mode: 'add' | 'remove', from: number, to: number) {
    let s = from
    const e = to
    // Never write into the past.
    s = Math.max(s, Math.ceil(Date.now() / SLOT) * SLOT)
    if (s >= e) return
    const range = { start: new Date(s).toISOString(), end: new Date(e).toISOString() }
    const label = `${formatDay(range.start)}, ${formatSpan(range)}`
    if (mode === 'remove' && bookings.some((b) => isOpen(b) && b.slot && overlaps(b.slot, range))) {
      status.say('Cancel or move the interview first to remove this free time')
      return
    }
    await status.run(
      mode === 'add' ? 'Adding free time' : 'Removing free time',
      async () => {
        // Read the current blocks first: the list on screen may be a moment behind the last tap.
        const current = await api.myAvailability(weekStart.toISOString(), weekEnd.toISOString())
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

  const clip = (r: TimeRange) =>
    Math.max(0, Math.min(ms(r.end), weekEnd.getTime()) - Math.max(ms(r.start), weekStart.getTime()))
  const freeMs = blocks.reduce((t, b) => t + clip(b.period), 0)

  const label = weekOffset === 0 ? 'This week' : `${formatShortDay(weekStart)} - ${formatShortDay(addDays(weekStart, 6))}`
  const days = Array.from({ length: 7 }, (_, d) => addDays(weekStart, d))

  return (
    <div onMouseLeave={tip.hide}>
      <div className="head-row">
        <h1 className="sm">Your free time</h1>
        <span className="small" style={{ marginLeft: 'auto' }}>
          {formatDuration(freeMs)} this week
        </span>
        <Button primary onClick={onBack}>
          Done
        </Button>
      </div>
      <p className="lede" style={{ marginTop: 12 }}>
        {narrow
          ? 'Select a half hour to mark it free. Select it again to remove it.'
          : "Click or drag down a day to mark when you're free. Drag over free time to remove it."}{' '}
        Free time is set for each date.{' '}
        {!phone && (
          <button type="button" className="link" onClick={() => setListView((v) => !v)}>
            {listView ? 'Use the week grid' : 'Use the list instead'}
          </button>
        )}
      </p>

      <div className="row" style={{ margin: '24px 0 16px' }}>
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

      {narrow ? (
        <div className="daylist">
          <div className="daystrip" role="group" aria-label="Day">
            {days.map((d, i) => (
              <button key={d.getTime()} type="button" aria-pressed={i === dayIdx} onClick={() => setDayIdx(i)}>
                {d.toLocaleDateString('en-US', { weekday: 'short' })}
                <b>{d.getDate()}</b>
              </button>
            ))}
          </div>
          {Array.from({ length: ROWS }, (_, row) => {
            const r = slotAt(dayIdx, row)
            const past = ms(r.end) <= now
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
                  disabled={past || !!booking || status.busy}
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
      ) : (
        <>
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
          <p className="small" style={{ marginTop: 16 }}>
            Light blue is free time. Mid blue is a request waiting for your answer. Dark blue is a confirmed interview. Hover a
            block for the details.
          </p>
        </>
      )}
      {tip.node}
    </div>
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
