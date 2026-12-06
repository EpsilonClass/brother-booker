import { useEffect, useMemo, useState } from 'react'
import { useAsync, useHotkeys, useNow, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { AvailabilityBlock, Booking, PledgeClass, Profile, TimeRange } from '../lib/types'
import {
  DAY,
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
import { Button, GroupBox } from '../ui/controls'
import { useTooltip } from '../ui/useTooltip'
import { ScheduleDialog } from './ScheduleDialog'
import { ConfirmDialog, Header, NextInterview, ProfileDialog, StatusBar } from './shared'
import { pickNext } from './util'

type Tab = 'requests' | 'upcoming' | 'history'

type DialogState =
  | { kind: 'reschedule'; booking: Booking }
  | { kind: 'cancel'; booking: Booking }
  | { kind: 'decline'; booking: Booking }
  | { kind: 'profile' }
  | null

const isOpen = (b: Booking) => b.status === 'pending' || b.status === 'confirmed'
const startMs = (b: Booking) => (b.slot ? new Date(b.slot.start).getTime() : 0)
const endMs = (b: Booking) => (b.slot ? new Date(b.slot.end).getTime() : 0)
const lengthOf = (b: Booking) => (b.slot ? formatDuration(endMs(b) - startMs(b)) : '')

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
  const [tab, setTab] = useState<Tab>('requests')
  const [dialog, setDialog] = useState<DialogState>(null)
  const [weekOffset, setWeekOffset] = useState(0)

  const now = useNow(30_000)
  const all = useMemo(() => bookings.data ?? [], [bookings.data])
  const requests = all.filter((b) => b.status === 'pending' && endMs(b) > now)
  const upcoming = all.filter((b) => b.status === 'confirmed')
  const history = all
    .filter((b) => !isOpen(b) || (b.status === 'pending' && endMs(b) <= now))
    .sort((a, b) => startMs(b) - startMs(a))
  const done = all.filter((b) => b.status === 'completed').length
  const next = pickNext(all, now)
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

  const rows = tab === 'requests' ? requests : tab === 'upcoming' ? upcoming : history

  return (
    <>
      <div className="app-body">
        <Header
          me={me}
          unread={unread}
          onProfile={() => setDialog({ kind: 'profile' })}
          onSignOut={onSignOut}
        >
          <span>
            {requests.length} request{requests.length === 1 ? '' : 's'}
          </span>
          <span className="sep" />
          <span>{done} done</span>
          <span className="sep" />
        </Header>

        <div style={{ display: 'flex', gap: 16, height: 236 }}>
          <NextInterview booking={next} viewer="brother">
            {next?.status === 'pending' ? (
              <>
                <Button primary onClick={() => confirm(next)}>
                  Confirm
                </Button>
                <Button onClick={() => setDialog({ kind: 'decline', booking: next })}>Decline</Button>
              </>
            ) : (
              <>
                <Button
                  primary
                  disabled={!next || startMs(next) > now}
                  onClick={() => next && complete(next)}
                >
                  Mark done
                </Button>
                <Button disabled={!next} onClick={() => next && setDialog({ kind: 'reschedule', booking: next })}>
                  Reschedule...
                </Button>
                <Button disabled={!next} onClick={() => next && setDialog({ kind: 'cancel', booking: next })}>
                  Cancel
                </Button>
              </>
            )}
          </NextInterview>

          <GroupBox caption="Interviews" style={{ flex: 1 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="seg">
                <Button on={tab === 'requests'} onClick={() => setTab('requests')}>
                  Requests {requests.length ? `(${requests.length})` : ''}
                </Button>
                <Button on={tab === 'upcoming'} onClick={() => setTab('upcoming')}>
                  Upcoming
                </Button>
                <Button on={tab === 'history'} onClick={() => setTab('history')}>
                  History
                </Button>
              </div>
              <InterviewList
                rows={rows}
                tab={tab}
                now={now}
                onConfirm={confirm}
                onDecline={(b) => setDialog({ kind: 'decline', booking: b })}
                onComplete={complete}
                onReschedule={(b) => setDialog({ kind: 'reschedule', booking: b })}
                onCancel={(b) => setDialog({ kind: 'cancel', booking: b })}
              />
            </div>
          </GroupBox>
        </div>

        <AvailabilityPanel
          bookings={all}
          weekOffset={weekOffset}
          setWeekOffset={setWeekOffset}
          reloadKey={bookings.data}
          now={now}
        />
      </div>

      <StatusBar right={`Brother, ${myClass ?? ''}`} />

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
// Right panel list
// ---------------------------------------------------------------------------

function InterviewList({
  rows,
  tab,
  now,
  onConfirm,
  onDecline,
  onComplete,
  onReschedule,
  onCancel,
}: {
  rows: Booking[]
  tab: Tab
  now: number
  onConfirm: (b: Booking) => void
  onDecline: (b: Booking) => void
  onComplete: (b: Booking) => void
  onReschedule: (b: Booking) => void
  onCancel: (b: Booking) => void
}) {
  const tip = useTooltip()
  return (
    <div className="list" style={{ height: 160 }}>
      <table>
        <colgroup>
          <col style={{ width: 172 }} />
          <col />
          <col style={{ width: 64 }} />
          <col style={{ width: tab === 'history' ? 110 : 196 }} />
        </colgroup>
        <thead>
          <tr>
            <th>When</th>
            <th>Pledge</th>
            <th>Time</th>
            <th>{tab === 'history' ? 'Status' : ''}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.id} {...tip.bind(b.slot ? `${formatDay(b.slot.start)}, ${formatSpan(b.slot)}\n${b.location}` : b.location)}>
              <td>{b.slot ? `${formatShortDay(b.slot.start)}, ${formatTime(b.slot.start)}` : ''}</td>
              <td>{b.pledge?.full_name}</td>
              <td>{lengthOf(b)}</td>
              <td className="actions">
                {tab === 'requests' && (
                  <>
                    <Button size="small" onClick={() => onConfirm(b)}>
                      Confirm
                    </Button>
                    <Button size="small" onClick={() => onDecline(b)}>
                      Decline
                    </Button>
                  </>
                )}
                {tab === 'upcoming' &&
                  (startMs(b) <= now ? (
                    <Button size="small" onClick={() => onComplete(b)}>
                      Mark done
                    </Button>
                  ) : (
                    <>
                      <Button size="small" onClick={() => onReschedule(b)}>
                        Move...
                      </Button>
                      <Button size="small" onClick={() => onCancel(b)}>
                        Cancel
                      </Button>
                    </>
                  ))}
                {tab === 'history' && <span className="caps" style={{ textAlign: 'left', display: 'block' }}>{b.status}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {tip.node}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Bottom panel: weekly availability, drag across a row to add or remove free time
// ---------------------------------------------------------------------------

const FIRST_HOUR = 8
const COLS = (24 - FIRST_HOUR) * 2
const SLOT = 30 * MINUTE
const CELL = 25
const GAP = 4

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

  const slotAt = (day: number, col: number): TimeRange => {
    const s = addDays(weekStart, day).getTime() + FIRST_HOUR * HOUR + col * SLOT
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

  const inPaint = (day: number, col: number) =>
    paint && paint.day === day && col >= Math.min(paint.from, paint.to) && col <= Math.max(paint.from, paint.to)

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

  const today = new Date(now).toDateString()
  const label =
    weekOffset === 0
      ? 'This week'
      : `${formatShortDay(weekStart)} - ${formatShortDay(addDays(weekStart, 6))}`

  return (
    <GroupBox caption="Availability" style={{ height: 330 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="row">
          <Button size="square" disabled={weekOffset <= 0} onClick={() => setWeekOffset((n) => n - 1)} aria-label="Previous week">
            &lt;
          </Button>
          <span style={{ width: 150, textAlign: 'center' }}>{label}</span>
          <Button size="square" disabled={weekOffset >= 5} onClick={() => setWeekOffset((n) => n + 1)} aria-label="Next week">
            &gt;
          </Button>
          <span style={{ flex: 1 }} />
          <Button disabled={weekOffset === 0} onClick={() => setWeekOffset(() => 0)}>
            Today
          </Button>
        </div>

        <div
          className="well"
          style={{ height: 250, padding: '10px 14px 10px', display: 'flex', flexDirection: 'column', userSelect: 'none' }}
          onMouseLeave={tip.hide}
        >
          <div style={{ position: 'relative', height: 18, marginLeft: 80 }}>
            {Array.from({ length: COLS / 4 }, (_, i) => {
              const h = FIRST_HOUR + i * 2
              const text = h === 12 ? '12p' : h > 12 ? `${h - 12}p` : `${h}a`
              return (
                <span key={h} className="well-label small" style={{ position: 'absolute', left: i * 4 * (CELL + GAP) }}>
                  {text}
                </span>
              )
            })}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: GAP }}>
            {Array.from({ length: 7 }, (_, day) => {
              const date = addDays(weekStart, day)
              const isToday = date.toDateString() === today
              const past = date.getTime() + DAY <= now
              return (
                <div key={day} style={{ display: 'flex', gap: GAP, alignItems: 'center' }}>
                  <span
                    className={isToday ? '' : past ? 'well-dim' : 'well-label'}
                    style={{ width: 80 - GAP, flex: 'none' }}
                  >
                    {date.toLocaleDateString('en-US', { weekday: 'short' })} {date.getDate()}
                  </span>
                  {Array.from({ length: COLS }, (_, col) => {
                    const r = slotAt(day, col)
                    const isPast = new Date(r.end).getTime() <= now
                    const booking = bookingAt(r)
                    const free = !!blockAt(r)
                    const painting = inPaint(day, col)
                    const level = painting
                      ? paint!.mode === 'add'
                        ? 'l2'
                        : ''
                      : booking
                        ? booking.status === 'confirmed'
                          ? 'l4'
                          : 'l3'
                        : free
                          ? 'l2'
                          : ''
                    const text = booking
                      ? `${formatTime(r.start)}  ${booking.status === 'confirmed' ? 'Interview' : 'Request'}: ${booking.pledge?.full_name}`
                      : `${formatTime(r.start)}  ${free ? 'Free' : 'Not free'}`
                    return (
                      <div
                        key={col}
                        className={`cell ${level} ${isPast ? 'past' : 'clickable'}`}
                        style={{ width: CELL, height: 22 }}
                        onMouseDown={(e) => {
                          if (isPast || e.button !== 0) return
                          e.preventDefault()
                          setPaint({ day, from: col, to: col, mode: free ? 'remove' : 'add' })
                        }}
                        onMouseEnter={() => paint && paint.day === day && !isPast && setPaint({ ...paint, to: col })}
                        {...tip.bind(`${formatDay(r.start)}\n${text}`)}
                      />
                    )
                  })}
                </div>
              )
            })}
          </div>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 'auto' }}>
            <span>
              <span className="well-label">Free</span> {formatDuration(freeMs)}
              <span className="well-label">{'    '}Booked</span> {formatDuration(bookedMs)}
            </span>
            <span className="legend">
              Not free <span className="cell" /> <span className="gap" />
              Free <span className="cell l2" /> <span className="gap" />
              Requested <span className="cell l3" /> <span className="gap" />
              Interview <span className="cell l4" />
            </span>
          </div>
          {tip.node}
        </div>
      </div>
    </GroupBox>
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
