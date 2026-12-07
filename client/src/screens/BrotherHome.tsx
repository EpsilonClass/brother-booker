import { useEffect, useMemo, useState } from 'react'
import { useAsync, useHotkeys, useNow, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { AvailabilityBlock, Booking, PledgeClass, Profile, TimeRange } from '../lib/types'
import {
  HOUR,
  MINUTE,
  addDays,
  formatDay,
  formatDuration,
  formatShortDay,
  formatSpan,
  formatTime,
  overlaps,
  startOfWeek,
} from '../lib/time'
import { Button } from '../ui/controls'
import { CheckIcon, ChevronIcon, XIcon } from '../ui/icons'
import { useTooltip } from '../ui/useTooltip'
import { ScheduleDialog } from './ScheduleDialog'
import { ConfirmDialog, PersonCard, ProfileDialog, StatusLine, TopBar, WeekGrid } from './shared'
import { shortWhen } from './util'

type DialogState =
  | { kind: 'reschedule'; booking: Booking }
  | { kind: 'cancel'; booking: Booking }
  | { kind: 'decline'; booking: Booking }
  | { kind: 'profile' }
  | null

const isOpen = (b: Booking) => b.status === 'pending' || b.status === 'confirmed'
const startMs = (b: Booking) => (b.slot ? new Date(b.slot.start).getTime() : 0)
const endMs = (b: Booking) => (b.slot ? new Date(b.slot.end).getTime() : 0)

export function BrotherHome({
  me,
  classes,
  unread,
  onSignOut,
  onProfileChange,
}: {
  me: Profile
  classes: PledgeClass[]
  unread: number | null
  onSignOut: () => void
  onProfileChange: (p: Profile) => void
}) {
  const status = useStatus()
  const bookings = useAsync(() => api.bookings(), [me.id])
  const [dialog, setDialog] = useState<DialogState>(null)
  const [weekOffset, setWeekOffset] = useState(0)

  const now = useNow(30_000)
  const all = useMemo(() => bookings.data ?? [], [bookings.data])
  const requests = all.filter((b) => b.status === 'pending' && endMs(b) > now).sort((a, b) => startMs(a) - startMs(b))
  const upcoming = all.filter((b) => b.status === 'confirmed').sort((a, b) => startMs(a) - startMs(b))
  const completed = all.filter((b) => b.status === 'completed').sort((a, b) => startMs(b) - startMs(a))
  const myClass = classes.find((c) => c.id === me.class_id)?.name

  const act = async (label: string, done: string, fn: () => Promise<unknown>) => {
    await status.run(label, fn, done)
    bookings.reload()
  }
  const confirm = (b: Booking) =>
    act('Confirming', `Confirmed ${b.pledge?.full_name}, ${formatDay(b.slot!.start)}`, () => api.confirmBooking(b.id))
  const complete = (b: Booking) =>
    act('Saving', `Marked interview with ${b.pledge?.full_name} done`, () => api.completeBooking(b.id))

  useHotkeys({ F2: () => setDialog({ kind: 'profile' }) }, dialog === null)

  return (
    <>
      <TopBar me={me} unread={unread} onProfile={() => setDialog({ kind: 'profile' })} onSignOut={onSignOut} />

      <main className="page">
        <div className="columns">
          <section className="column">
            <div className="column-head">
              <h2>Upcoming</h2>
            </div>
            <div className="panel">
              {upcoming.length === 0 && <div className="empty">No interviews scheduled</div>}
              {upcoming.map((b) => (
                <PersonCard
                  key={b.id}
                  name={b.pledge?.full_name ?? 'Unknown'}
                  left={b.location}
                  right={b.slot && shortWhen(b.slot.start)}
                >
                  <div className="actions">
                    {startMs(b) <= now ? (
                      <Button size="small" primary onClick={() => complete(b)}>
                        Mark done
                      </Button>
                    ) : (
                      <>
                        <Button size="small" ghost onClick={() => setDialog({ kind: 'reschedule', booking: b })}>
                          Reschedule
                        </Button>
                        <Button size="small" ghost onClick={() => setDialog({ kind: 'cancel', booking: b })}>
                          Cancel
                        </Button>
                      </>
                    )}
                  </div>
                </PersonCard>
              ))}
            </div>
          </section>

          <section className="column">
            <div className="column-head">
              <h2>Completed</h2>
            </div>
            <div className="panel">
              {completed.length === 0 && <div className="empty">No completed interviews yet</div>}
              {completed.map((b) => (
                <PersonCard
                  key={b.id}
                  done
                  name={b.pledge?.full_name ?? 'Unknown'}
                  left={b.location}
                  right={b.slot && shortWhen(b.slot.start)}
                />
              ))}
            </div>
          </section>

          <section className="column">
            <div className="column-head">
              <h2>Pending Requests</h2>
              {requests.length > 0 && <span className="badge">{requests.length}</span>}
            </div>
            <div className="panel">
              {requests.length === 0 && <div className="empty">No new requests</div>}
              {requests.map((b) => (
                <PersonCard
                  key={b.id}
                  name={b.pledge?.full_name ?? 'Unknown'}
                  left={b.location}
                  right={b.slot && shortWhen(b.slot.start)}
                >
                  <div className="actions">
                    <Button
                      primary
                      size="icon"
                      title="Accept"
                      aria-label={`Accept ${b.pledge?.full_name}`}
                      onClick={() => confirm(b)}
                    >
                      <CheckIcon />
                    </Button>
                    <Button
                      size="icon"
                      title="Decline"
                      aria-label={`Decline ${b.pledge?.full_name}`}
                      onClick={() => setDialog({ kind: 'decline', booking: b })}
                    >
                      <XIcon />
                    </Button>
                  </div>
                </PersonCard>
              ))}
            </div>
          </section>
        </div>

        <AvailabilityPanel
          bookings={all}
          weekOffset={weekOffset}
          setWeekOffset={setWeekOffset}
          reloadKey={bookings.data}
          now={now}
        />
      </main>

      <StatusLine />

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
          ok={dialog.kind === 'cancel' ? 'Cancel interview' : 'Decline'}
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
      {dialog?.kind === 'profile' && (
        <ProfileDialog me={me} className={myClass} onSaved={onProfileChange} onClose={() => setDialog(null)} />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Weekly availability: drag down a day to add or remove free time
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

function AvailabilityPanel({
  bookings,
  weekOffset,
  setWeekOffset,
  reloadKey,
  now,
}: {
  bookings: Booking[]
  weekOffset: number
  setWeekOffset: (fn: (n: number) => number) => void
  reloadKey: unknown
  now: number
}) {
  const status = useStatus()
  const tip = useTooltip()
  const thisWeek = startOfWeek(new Date(now)).getTime()
  const weekStart = useMemo(() => addDays(new Date(thisWeek), weekOffset * 7), [thisWeek, weekOffset])
  const weekEnd = addDays(weekStart, 7)
  const avail = useAsync(
    () => api.myAvailability(weekStart.toISOString(), weekEnd.toISOString()),
    [weekStart.getTime(), reloadKey],
  )
  const blocks = useMemo(() => avail.data ?? [], [avail.data])
  const [paint, setPaint] = useState<Paint | null>(null)

  const slotAt = (day: number, row: number): TimeRange => {
    const s = addDays(weekStart, day).getTime() + FIRST_HOUR * HOUR + row * SLOT
    return { start: new Date(s).toISOString(), end: new Date(s + SLOT).toISOString() }
  }
  const blockAt = (r: TimeRange) => blocks.find((b) => b.period.start <= r.start && b.period.end >= r.end)
  const bookingAt = (r: TimeRange) => bookings.find((b) => isOpen(b) && b.slot && overlaps(b.slot, r))

  async function apply(p: Paint) {
    const lo = Math.min(p.from, p.to)
    const hi = Math.max(p.from, p.to)
    let s = new Date(slotAt(p.day, lo).start).getTime()
    const e = new Date(slotAt(p.day, hi).end).getTime()
    // Never write into the past.
    s = Math.max(s, Math.ceil(Date.now() / SLOT) * SLOT)
    if (s >= e) return
    const range = { start: new Date(s).toISOString(), end: new Date(e).toISOString() }
    const label = `${formatDay(range.start)}, ${formatSpan(range)}`
    await status.run(
      p.mode === 'add' ? 'Adding free time' : 'Removing free time',
      () => (p.mode === 'add' ? addRange(blocks, s, e) : removeRange(blocks, s, e)),
      p.mode === 'add' ? `Free ${label}` : `Removed ${label}`,
    )
    avail.reload()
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

  // Totals for the visible week.
  const weekRange = { start: weekStart.toISOString(), end: weekEnd.toISOString() }
  const clip = (r: TimeRange) =>
    Math.max(
      0,
      Math.min(new Date(r.end).getTime(), weekEnd.getTime()) - Math.max(new Date(r.start).getTime(), weekStart.getTime()),
    )
  const freeMs = blocks.reduce((t, b) => t + clip(b.period), 0)
  const bookedMs = bookings
    .filter((b) => (isOpen(b) || b.status === 'completed') && b.slot && overlaps(b.slot, weekRange))
    .reduce((t, b) => t + clip(b.slot!), 0)

  const label =
    weekOffset === 0 ? 'This week' : `${formatShortDay(weekStart)} - ${formatShortDay(addDays(weekStart, 6))}`
  const days = Array.from({ length: 7 }, (_, d) => addDays(weekStart, d))

  return (
    <section className="stack" style={{ gap: 20 }}>
      <div>
        <h2>My Availability</h2>
        <p className="muted" style={{ marginTop: 6 }}>
          Click or drag down a day to mark when you're free. Drag over free time to remove it.
        </p>
      </div>

      <div className="panel" style={{ padding: '24px 28px', maxWidth: 900 }} onMouseLeave={tip.hide}>
        <div className="row" style={{ marginBottom: 20 }}>
          <Button
            ghost
            size="small"
            disabled={weekOffset <= 0}
            onClick={() => setWeekOffset((n) => n - 1)}
            aria-label="Previous week"
          >
            <ChevronIcon dir="left" />
          </Button>
          <span style={{ minWidth: 130, textAlign: 'center', fontWeight: 500 }}>{label}</span>
          <Button
            ghost
            size="small"
            disabled={weekOffset >= 5}
            onClick={() => setWeekOffset((n) => n + 1)}
            aria-label="Next week"
          >
            <ChevronIcon dir="right" />
          </Button>
          {weekOffset !== 0 && (
            <Button ghost size="small" onClick={() => setWeekOffset(() => 0)}>
              Today
            </Button>
          )}
          <span className="spacer" />
          <span className="muted small">
            Free {formatDuration(freeMs)} · Booked {formatDuration(bookedMs)}
          </span>
        </div>

        <WeekGrid
          days={days}
          rows={ROWS}
          firstMinute={FIRST_HOUR * 60}
          stepMin={30}
          today={new Date(now).toDateString()}
          cell={(day, row) => {
            const r = slotAt(day, row)
            const isPast = new Date(r.end).getTime() <= now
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
              ? `${formatTime(r.start)}  ${booking.status === 'confirmed' ? 'Interview' : 'Request'}: ${booking.pledge?.full_name}`
              : `${formatTime(r.start)}  ${free ? 'Free' : 'Not free'}`
            return {
              className: `${state} ${isPast ? 'past' : 'clickable'}`,
              onMouseDown: (e) => {
                if (isPast || e.button !== 0) return
                e.preventDefault()
                setPaint({ day, from: row, to: row, mode: free ? 'remove' : 'add' })
              },
              onMouseEnter: () => paint && paint.day === day && !isPast && setPaint({ ...paint, to: row }),
              ...tip.bind(`${formatDay(r.start)}\n${text}`),
            }
          }}
        />

        <div className="legend" style={{ marginTop: 20 }}>
          <span>
            <i style={{ background: 'var(--navy-100)' }} />
            Free
          </span>
          <span>
            <i style={{ background: 'var(--navy-300)' }} />
            Requested
          </span>
          <span>
            <i style={{ background: 'var(--navy)' }} />
            Interview
          </span>
        </div>
        {tip.node}
      </div>
    </section>
  )
}

/** Add [s, e), merging with any block it overlaps or touches (bookings must fit inside one block). */
async function addRange(blocks: AvailabilityBlock[], s: number, e: number) {
  const ms = (x: string) => new Date(x).getTime()
  const touching = blocks.filter((b) => ms(b.period.start) <= e && ms(b.period.end) >= s)
  const start = Math.min(s, ...touching.map((b) => ms(b.period.start)))
  const end = Math.max(e, ...touching.map((b) => ms(b.period.end)))
  for (const b of touching) await api.deleteAvailability(b.id)
  await api.addAvailability(new Date(start).toISOString(), new Date(end).toISOString())
}

/** Remove [s, e), splitting any block it cuts through. */
async function removeRange(blocks: AvailabilityBlock[], s: number, e: number) {
  const ms = (x: string) => new Date(x).getTime()
  for (const b of blocks.filter((b) => ms(b.period.start) < e && ms(b.period.end) > s)) {
    await api.deleteAvailability(b.id)
    const bs = ms(b.period.start)
    const be = ms(b.period.end)
    if (bs < s) await api.addAvailability(b.period.start, new Date(s).toISOString())
    if (be > e) await api.addAvailability(new Date(e).toISOString(), b.period.end)
  }
}
