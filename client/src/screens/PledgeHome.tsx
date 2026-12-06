import { useMemo, useState } from 'react'
import { useAsync, useHotkeys, useNow, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { Booking, PledgeClass, Profile, ProgressItem, ProgressStatus } from '../lib/types'
import { formatDay, formatShortDay, formatSpan, formatTime } from '../lib/time'
import { Button, Combo, GroupBox, ProgressBar } from '../ui/controls'
import { useTooltip } from '../ui/useTooltip'
import { ScheduleDialog, type ScheduleMode } from './ScheduleDialog'
import { ConfirmDialog, Header, NextInterview, ProfileDialog, StatusBar } from './shared'
import { initials, pickNext } from './util'

const STATUS_LABEL: Record<ProgressStatus, string> = {
  not_started: 'Not started',
  pending: 'Pending',
  confirmed: 'Confirmed',
  completed: 'Done',
  exempt: 'Exempt',
}

const STATUS_CELL: Record<ProgressStatus, string> = {
  not_started: '',
  pending: 'l2',
  confirmed: 'l3',
  completed: 'l4',
  exempt: 'hatch',
}

type DialogState =
  | { kind: 'schedule'; mode: ScheduleMode }
  | { kind: 'cancel'; booking: Booking }
  | { kind: 'profile' }
  | null

export function PledgeHome({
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
  const progress = useAsync(() => api.progress(me.id), [me.id])
  const bookings = useAsync(() => api.bookings({ status: ['pending', 'confirmed', 'completed'] }), [me.id])
  const [selected, setSelected] = useState<string | null>(null)
  const [view, setView] = useState<'grid' | 'list'>('grid')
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
  const next = pickNext(bookings.data ?? [], now)
  const bookable = items.filter((i) => i.status === 'not_started').map((i) => i.brother)
  const selectedItem = items.find((i) => i.brother.id === selected) ?? null

  const openBook = (brotherId?: string) =>
    bookable.length && setDialog({ kind: 'schedule', mode: { kind: 'book', brothers: bookable, brotherId } })
  const openReschedule = (b: Booking) =>
    setDialog({ kind: 'schedule', mode: { kind: 'reschedule', booking: b, byBrother: false } })

  useHotkeys(
    {
      b: () => openBook(selectedItem?.status === 'not_started' ? selectedItem.brother.id : undefined),
      Escape: () => setSelected(null),
      F2: () => setDialog({ kind: 'profile' }),
    },
    dialog === null,
  )

  const counts = countBy(items)
  const total = progress.data?.total ?? 0
  const done = progress.data?.done ?? 0
  const myClass = classes.find((c) => c.id === me.class_id)?.name

  return (
    <>
      <div className="app-body">
        <Header
          me={me}
          unread={unread}
          onProfile={() => setDialog({ kind: 'profile' })}
          onSignOut={onSignOut}
        >
          <ProgressBar value={done} max={total} />
          <span>
            {done} / {total} interviewed
          </span>
          <span className="sep" />
        </Header>

        <div style={{ display: 'flex', gap: 16, height: 236 }}>
          <NextInterview booking={next} viewer="pledge">
            <Button primary onClick={() => openBook()} disabled={!bookable.length}>
              Book interview...
            </Button>
            <Button onClick={() => next && openReschedule(next)} disabled={!next}>
              Reschedule...
            </Button>
            <Button onClick={() => next && setDialog({ kind: 'cancel', booking: next })} disabled={!next}>
              Cancel
            </Button>
          </NextInterview>

          {selectedItem ? (
            <BrotherPanel
              item={selectedItem}
              booking={selectedItem.booking_id ? (bookingById.get(selectedItem.booking_id) ?? null) : null}
              className={className(selectedItem.brother.class_id)}
              onBook={() => openBook(selectedItem.brother.id)}
              onReschedule={openReschedule}
              onCancel={(b) => setDialog({ kind: 'cancel', booking: b })}
            />
          ) : (
            <OverviewPanel counts={counts} done={done} total={total} bookings={bookings.data ?? []} now={now} />
          )}
        </div>

        <GroupBox caption="Brothers" style={{ height: 330 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="row">
              <div className="seg">
                <Button on={view === 'grid'} onClick={() => setView('grid')}>
                  Grid
                </Button>
                <Button on={view === 'list'} onClick={() => setView('list')}>
                  List
                </Button>
              </div>
              <span style={{ flex: 1 }} />
              <label htmlFor="class-filter">Class</label>
              <Combo
                id="class-filter"
                width={180}
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              >
                <option value="all">All</option>
                {classes
                  .filter((c) => items.some((i) => i.brother.class_id === c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </Combo>
            </div>

            {progress.error ? (
              <div className="error-text">{progress.error}</div>
            ) : view === 'grid' ? (
              <BrotherGrid
                items={items}
                classes={classes}
                classFilter={classFilter}
                selected={selected}
                bookingById={bookingById}
                onSelect={(id) => setSelected((s) => (s === id ? null : id))}
                done={done}
                total={total}
              />
            ) : (
              <BrotherList
                items={items.filter((i) => classFilter === 'all' || i.brother.class_id === classFilter)}
                className={className}
                bookingById={bookingById}
                selected={selected}
                onSelect={(id) => setSelected((s) => (s === id ? null : id))}
                onBook={openBook}
              />
            )}
          </div>
        </GroupBox>
      </div>

      <StatusBar right={`Pledge, ${myClass ?? ''}`} />

      {dialog?.kind === 'schedule' && (
        <ScheduleDialog
          mode={dialog.mode}
          myBusy={
            dialog.mode.kind === 'reschedule'
              ? myBusy.filter((s) => s !== (dialog.mode as { booking: Booking }).booking.slot)
              : myBusy
          }
          onDone={(b) => {
            setSelected(b.brother_id)
            refresh()
          }}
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
      {dialog?.kind === 'profile' && (
        <ProfileDialog me={me} className={myClass} onSaved={onProfileChange} onClose={() => setDialog(null)} />
      )}
    </>
  )
}

function countBy(items: ProgressItem[]) {
  const c: Record<ProgressStatus, number> = { not_started: 0, pending: 0, confirmed: 0, completed: 0, exempt: 0 }
  for (const i of items) c[i.status]++
  return c
}

// ---------------------------------------------------------------------------
// Right panel: overview (nothing selected)
// ---------------------------------------------------------------------------

function OverviewPanel({
  counts,
  done,
  total,
  bookings,
  now,
}: {
  counts: Record<ProgressStatus, number>
  done: number
  total: number
  bookings: Booking[]
  now: number
}) {
  const upcoming = bookings
    .filter((b) => (b.status === 'pending' || b.status === 'confirmed') && b.slot && new Date(b.slot.end).getTime() > now)
    .sort((a, b) => a.slot!.start.localeCompare(b.slot!.start))
    .slice(0, 6)

  return (
    <GroupBox caption="Overview" style={{ flex: 1 }}>
      <div style={{ display: 'flex', gap: 40 }}>
        <div className="kv">
          <span className="head">Interviews</span>
          <span className="k">Done</span>
          <span>
            {done} / {total}
          </span>
          <span className="k">Confirmed</span>
          <span>{counts.confirmed}</span>
          <span className="k">Pending</span>
          <span>{counts.pending}</span>
          <span className="k">Not started</span>
          <span>{counts.not_started}</span>
          <span className="k">Exempt</span>
          <span>{counts.exempt}</span>
        </div>
        <div className="kv" style={{ gridTemplateColumns: 'max-content max-content max-content', columnGap: 16 }}>
          <span className="head">Upcoming</span>
          {upcoming.length === 0 && <span className="k">None</span>}
          {upcoming.map((b) => (
            <Row3
              key={b.id}
              a={`${formatShortDay(b.slot!.start)} ${formatTime(b.slot!.start)}`}
              b={b.brother?.full_name ?? ''}
              c={b.status === 'pending' ? 'PENDING' : ''}
            />
          ))}
        </div>
      </div>
    </GroupBox>
  )
}

function Row3({ a, b, c }: { a: string; b: string; c: string }) {
  return (
    <>
      <span className="k">{a}</span>
      <span>{b}</span>
      <span className="muted">{c}</span>
    </>
  )
}

// ---------------------------------------------------------------------------
// Right panel: one brother
// ---------------------------------------------------------------------------

function BrotherPanel({
  item,
  booking,
  className,
  onBook,
  onReschedule,
  onCancel,
}: {
  item: ProgressItem
  booking: Booking | null
  className: string
  onBook: () => void
  onReschedule: (b: Booking) => void
  onCancel: (b: Booking) => void
}) {
  const profile = useAsync(() => api.profile(item.brother.id), [item.brother.id])
  const open = booking && (booking.status === 'pending' || booking.status === 'confirmed')
  const bio = profile.data?.bio?.trim()

  return (
    <GroupBox caption="Brother" style={{ flex: 1 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span>
            {item.brother.full_name}
            <span className="muted">
              {'  '}
              {className}
            </span>
          </span>
          {item.status === 'not_started' && (
            <Button primary onClick={onBook}>
              Book interview...
            </Button>
          )}
          {open && (
            <span className="row">
              <Button onClick={() => onReschedule(booking)}>Reschedule...</Button>
              <Button onClick={() => onCancel(booking)}>Cancel</Button>
            </span>
          )}
        </div>
        <div className="kv">
          <span className="k">Status</span>
          <span className="caps">{STATUS_LABEL[item.status]}</span>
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
              <span style={{ whiteSpace: 'normal', maxWidth: 440 }}>{bio}</span>
            </>
          )}
        </div>
      </div>
    </GroupBox>
  )
}

// ---------------------------------------------------------------------------
// Bottom panel: grid of brothers by class, shaded by status
// ---------------------------------------------------------------------------

function BrotherGrid({
  items,
  classes,
  classFilter,
  selected,
  bookingById,
  onSelect,
  done,
  total,
}: {
  items: ProgressItem[]
  classes: PledgeClass[]
  classFilter: number | 'all'
  selected: string | null
  bookingById: Map<string, Booking>
  onSelect: (id: string) => void
  done: number
  total: number
}) {
  const tip = useTooltip()
  const rows = classes
    .filter((c) => classFilter === 'all' || c.id === classFilter)
    .map((c) => ({ cls: c, items: items.filter((i) => i.brother.class_id === c.id) }))
    .filter((r) => r.items.length)

  const describe = (i: ProgressItem) => {
    const b = i.booking_id ? bookingById.get(i.booking_id) : undefined
    const when = b?.slot && i.status !== 'exempt' ? ` ${formatShortDay(b.slot.start)}, ${formatTime(b.slot.start)}` : ''
    return `${i.brother.full_name}\n${STATUS_LABEL[i.status]}${when}`
  }

  return (
    <div className="well" style={{ height: 250, padding: '12px 14px', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {rows.map(({ cls, items }) => (
          <div key={cls.id} style={{ display: 'flex', gap: 4 }}>
            <span className="well-label" style={{ width: 76, flex: 'none', lineHeight: '26px' }}>
              {cls.name}
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {items.map((i) => (
                <div
                  key={i.brother.id}
                  role="button"
                  aria-label={describe(i)}
                  tabIndex={0}
                  className={`cell clickable ${STATUS_CELL[i.status]} ${selected === i.brother.id ? 'selected' : ''}`}
                  onClick={() => onSelect(i.brother.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect(i.brother.id)}
                  {...tip.bind(describe(i))}
                >
                  {initials(i.brother.full_name)}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="row" style={{ justifyContent: 'space-between', paddingTop: 8 }}>
        <span>
          <span className="well-label">Done</span> {done} / {total}
          <span className="well-label">{'    '}Remaining</span> {total - done}
        </span>
        <span className="legend">
          Not started <span className="cell" /> <span className="gap" />
          Pending <span className="cell l2" /> <span className="gap" />
          Confirmed <span className="cell l3" /> <span className="gap" />
          Done <span className="cell l4" /> <span className="gap" />
          Exempt <span className="cell hatch" />
        </span>
      </div>
      {tip.node}
    </div>
  )
}

function BrotherList({
  items,
  className,
  bookingById,
  selected,
  onSelect,
  onBook,
}: {
  items: ProgressItem[]
  className: (id: number) => string
  bookingById: Map<string, Booking>
  selected: string | null
  onSelect: (id: string) => void
  onBook: (id: string) => void
}) {
  return (
    <div className="list" style={{ height: 250 }}>
      <table>
        <colgroup>
          <col style={{ width: 240 }} />
          <col style={{ width: 120 }} />
          <col style={{ width: 140 }} />
          <col />
          <col style={{ width: 110 }} />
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
              <tr
                key={i.brother.id}
                className={selected === i.brother.id ? 'sel' : ''}
                onClick={() => onSelect(i.brother.id)}
              >
                <td>{i.brother.full_name}</td>
                <td>{className(i.brother.class_id)}</td>
                <td>{STATUS_LABEL[i.status]}</td>
                <td>{b?.slot && i.status !== 'exempt' ? `${formatDay(b.slot.start)}, ${formatTime(b.slot.start)}` : ''}</td>
                <td className="actions">
                  {i.status === 'not_started' && (
                    <Button
                      size="small"
                      onClick={(e) => {
                        e.stopPropagation()
                        onBook(i.brother.id)
                      }}
                    >
                      Book...
                    </Button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
