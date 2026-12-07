import { useMemo, useState } from 'react'
import { useAsync, useHotkeys, useNow, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { Booking, PledgeClass, Profile, ProgressItem, ProgressStatus } from '../lib/types'
import { addDays, formatDay, formatSpan, formatTime, startOfWeek } from '../lib/time'
import { Button, Dialog } from '../ui/controls'
import { PersonIcon } from '../ui/icons'
import { ScheduleDialog, type ScheduleMode } from './ScheduleDialog'
import { ConfirmDialog, PersonCard } from './shared'
import { shortWhen } from './util'

const STATUS_LABEL: Record<ProgressStatus, string> = {
  not_started: 'Book now',
  pending: 'Requested',
  confirmed: 'Confirmed',
  completed: 'Done',
  exempt: 'Exempt',
}

type DialogState =
  | { kind: 'schedule'; mode: ScheduleMode }
  | { kind: 'cancel'; booking: Booking }
  | { kind: 'brother'; id: string }
  | null

export function PledgeHome({
  me,
  classes,
  onMessage,
}: {
  me: Profile
  classes: PledgeClass[]
  onMessage: (userId: string) => void
}) {
  const status = useStatus()
  const progress = useAsync(() => api.progress(me.id), [me.id])
  const bookings = useAsync(() => api.bookings({ status: ['pending', 'confirmed', 'completed'] }), [me.id])
  const [view, setView] = useState<'brothers' | 'log'>('brothers')
  const [classFilter, setClassFilter] = useState<number | 'all'>('all')
  const [dialog, setDialog] = useState<DialogState>(null)
  const now = useNow(30_000)

  const refresh = () => {
    progress.reload()
    bookings.reload()
  }

  const className = (id: number) => classes.find((c) => c.id === id)?.name ?? `Class ${id}`
  const items = useMemo(() => progress.data?.items ?? [], [progress.data])
  const bookingById = useMemo(() => new Map((bookings.data ?? []).map((b) => [b.id, b])), [bookings.data])
  const myBusy = useMemo(
    () =>
      (bookings.data ?? [])
        .filter((b) => (b.status === 'pending' || b.status === 'confirmed') && b.slot)
        .map((b) => b.slot!),
    [bookings.data],
  )
  const upcoming = (bookings.data ?? [])
    .filter((b) => (b.status === 'pending' || b.status === 'confirmed') && b.slot && new Date(b.slot.end).getTime() > now)
    .sort((a, b) => a.slot!.start.localeCompare(b.slot!.start))
  const bookable = items.filter((i) => i.status === 'not_started').map((i) => i.brother)
  const shown = items.filter((i) => classFilter === 'all' || i.brother.class_id === classFilter)
  // Brother cards grouped by class, newest class (highest seq) first; brothers in an unknown class go last.
  const byClass = [
    ...[...classes].sort((a, b) => b.seq - a.seq).map((c) => ({ id: c.id, name: c.name })),
    ...[...new Set(shown.map((i) => i.brother.class_id))]
      .filter((id) => !classes.some((c) => c.id === id))
      .map((id) => ({ id, name: className(id) })),
  ]
    .map((c) => ({ ...c, items: shown.filter((i) => i.brother.class_id === c.id) }))
    .filter((g) => g.items.length)
  const brotherItem = dialog?.kind === 'brother' ? items.find((i) => i.brother.id === dialog.id) : undefined

  const openBook = (brotherId?: string) =>
    bookable.length && setDialog({ kind: 'schedule', mode: { kind: 'book', brothers: bookable, brotherId } })
  const openReschedule = (b: Booking) =>
    setDialog({ kind: 'schedule', mode: { kind: 'reschedule', booking: b, byBrother: false } })
  const openBrother = (i: ProgressItem) =>
    i.status === 'not_started' ? openBook(i.brother.id) : setDialog({ kind: 'brother', id: i.brother.id })

  useHotkeys({ b: () => openBook() }, dialog === null)

  const total = progress.data?.total ?? 0
  const done = progress.data?.done ?? 0
  const pending = items.filter((i) => i.status === 'pending').length

  // Group upcoming interviews by week.
  const weekStart = startOfWeek(new Date(now)).getTime()
  const nextWeek = addDays(new Date(weekStart), 7).getTime()
  const weekAfter = addDays(new Date(weekStart), 14).getTime()
  const groups = [
    { title: 'This Week', items: upcoming.filter((b) => new Date(b.slot!.start).getTime() < nextWeek) },
    {
      title: 'Next Week',
      items: upcoming.filter((b) => {
        const t = new Date(b.slot!.start).getTime()
        return t >= nextWeek && t < weekAfter
      }),
    },
    { title: 'Later', items: upcoming.filter((b) => new Date(b.slot!.start).getTime() >= weekAfter) },
  ].filter((g) => g.items.length)

  return (
    <>
      <main className="page pledge-layout">
        <section className="stack" style={{ gap: 24 }}>
          <h1>Dashboard</h1>

          <div className="stats">
            <div className="stat">
              <div className="label">Completed interviews</div>
              <div className="value">
                {done}/{total}
              </div>
              <div className="sub">{total - done} remaining</div>
            </div>
            <div className="stat">
              <div className="label">Scheduled interviews</div>
              <div className="value">{upcoming.length}</div>
              <div className="sub">{pending ? `${pending} awaiting confirmation` : 'All confirmed'}</div>
            </div>
          </div>

          <div className="row">
            <Button primary onClick={() => setView((v) => (v === 'log' ? 'brothers' : 'log'))}>
              {view === 'log' ? 'View brothers' : 'View meeting log'}
            </Button>
            <span className="spacer" />
            <select
              className="field sm"
              style={{ width: 180 }}
              aria-label="Class"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
            >
              <option value="all">All classes</option>
              {[...classes]
                .sort((a, b) => b.seq - a.seq)
                .filter((c) => items.some((i) => i.brother.class_id === c.id))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="panel">
            {progress.error ? (
              <div className="error-text">{progress.error}</div>
            ) : view === 'brothers' ? (
              <div className="class-groups">
                {byClass.map(({ id, name, items }) => (
                  <div key={id} className="class-group">
                    <div className="class-head">
                      <h3>{name}</h3>
                      <span className="muted small">
                        {items.filter((i) => i.status === 'completed' || i.status === 'exempt').length}/{items.length}{' '}
                        done
                      </span>
                    </div>
                    <div className="brother-grid">
                      {items.map((i) => (
                        <PersonCard
                          key={i.brother.id}
                          name={i.brother.full_name}
                          left={STATUS_LABEL[i.status]}
                          done={i.status === 'completed' || i.status === 'exempt'}
                          onClick={() => openBrother(i)}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <MeetingLog items={shown} className={className} bookingById={bookingById} onOpen={openBrother} />
            )}
          </div>
        </section>

        <aside className="stack" style={{ gap: 24 }}>
          <h1>
            Upcoming <span className="muted" style={{ fontWeight: 500, marginLeft: 8 }}>{upcoming.length}</span>
          </h1>
          <div className="panel">
            {groups.length === 0 && <div className="empty">Nothing scheduled yet.</div>}
            {groups.map((g) => (
              <div key={g.title} className="upcoming-group">
                <h3>{g.title}</h3>
                {g.items.map((b) => (
                  <PersonCard
                    key={b.id}
                    name={b.brother?.full_name ?? 'Unknown'}
                    tag={b.status === 'pending' ? 'Pending' : undefined}
                    left={b.location}
                    right={shortWhen(b.slot!.start)}
                    onClick={() => setDialog({ kind: 'brother', id: b.brother_id })}
                  />
                ))}
              </div>
            ))}
          </div>
        </aside>
      </main>

      {dialog?.kind === 'schedule' && (
        <ScheduleDialog
          mode={dialog.mode}
          myBusy={
            dialog.mode.kind === 'reschedule'
              ? myBusy.filter((s) => s !== (dialog.mode as { booking: Booking }).booking.slot)
              : myBusy
          }
          onDone={refresh}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'cancel' && (
        <ConfirmDialog
          title="Cancel interview"
          ok="Cancel interview"
          message={
            <>
              Cancel your interview with {dialog.booking.brother?.full_name} on{' '}
              {dialog.booking.slot && `${formatDay(dialog.booking.slot.start)}, ${formatTime(dialog.booking.slot.start)}`}?
            </>
          }
          onOk={async () => {
            await status.run('Cancelling', () => api.cancelBooking(dialog.booking.id), 'Interview cancelled')
            refresh()
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {brotherItem && (
        <BrotherDialog
          item={brotherItem}
          booking={brotherItem.booking_id ? (bookingById.get(brotherItem.booking_id) ?? null) : null}
          className={className(brotherItem.brother.class_id)}
          onBook={() => openBook(brotherItem.brother.id)}
          onReschedule={openReschedule}
          onCancel={(b) => setDialog({ kind: 'cancel', booking: b })}
          onMessage={() => onMessage(brotherItem.brother.id)}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// One brother: status, interview details, bio
// ---------------------------------------------------------------------------

function BrotherDialog({
  item,
  booking,
  className,
  onBook,
  onReschedule,
  onCancel,
  onMessage,
  onClose,
}: {
  item: ProgressItem
  booking: Booking | null
  className: string
  onBook: () => void
  onReschedule: (b: Booking) => void
  onCancel: (b: Booking) => void
  onMessage: () => void
  onClose: () => void
}) {
  const profile = useAsync(() => api.profile(item.brother.id), [item.brother.id])
  const open = booking && (booking.status === 'pending' || booking.status === 'confirmed')
  const bio = profile.data?.bio?.trim()

  return (
    <Dialog title={item.brother.full_name} onClose={onClose} width={480}>
      <div className="row" style={{ gap: 14 }}>
        <PersonIcon size={40} />
        <div>
          <div className="muted">{className}</div>
          <span className="tag">{item.status === 'not_started' ? 'Not started' : STATUS_LABEL[item.status]}</span>
        </div>
      </div>
      <div className="kv">
        {booking?.slot && item.status !== 'exempt' && (
          <>
            <span className="k">{item.status === 'completed' ? 'Met' : 'When'}</span>
            <span>
              {formatDay(booking.slot.start)}, {formatSpan(booking.slot)}
            </span>
            <span className="k">Where</span>
            <span>{booking.location}</span>
          </>
        )}
        {item.exemption_reason && (
          <>
            <span className="k">Reason</span>
            <span>{item.exemption_reason}</span>
          </>
        )}
        {bio && (
          <>
            <span className="k">Bio</span>
            <span>{bio}</span>
          </>
        )}
      </div>
      <div className="dialog-actions">
        <Button ghost onClick={onMessage}>
          Message
        </Button>
        <span className="spacer" />
        <Button onClick={onClose}>Close</Button>
        {item.status === 'not_started' && (
          <Button primary onClick={onBook}>
            Book interview
          </Button>
        )}
        {open && (
          <>
            <Button onClick={() => onCancel(booking)}>Cancel interview</Button>
            <Button primary onClick={() => onReschedule(booking)}>
              Reschedule
            </Button>
          </>
        )}
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Meeting log: every brother as a table row
// ---------------------------------------------------------------------------

function MeetingLog({
  items,
  className,
  bookingById,
  onOpen,
}: {
  items: ProgressItem[]
  className: (id: number) => string
  bookingById: Map<string, Booking>
  onOpen: (i: ProgressItem) => void
}) {
  return (
    <div style={{ maxHeight: 520, overflowY: 'auto' }}>
      <table className="table">
        <colgroup>
          <col style={{ width: '32%' }} />
          <col style={{ width: '16%' }} />
          <col style={{ width: '16%' }} />
          <col />
          <col style={{ width: 90 }} />
        </colgroup>
        <thead>
          <tr>
            <th>Name</th>
            <th>Class</th>
            <th>Status</th>
            <th>When</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((i) => {
            const b = i.booking_id ? bookingById.get(i.booking_id) : undefined
            return (
              <tr key={i.brother.id}>
                <td>{i.brother.full_name}</td>
                <td className="muted">{className(i.brother.class_id)}</td>
                <td>{i.status === 'not_started' ? 'Not started' : STATUS_LABEL[i.status]}</td>
                <td className="muted">{b?.slot && i.status !== 'exempt' ? shortWhen(b.slot.start) : ''}</td>
                <td className="actions">
                  <Button size="small" ghost onClick={() => onOpen(i)}>
                    {i.status === 'not_started' ? 'Book' : 'View'}
                  </Button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
