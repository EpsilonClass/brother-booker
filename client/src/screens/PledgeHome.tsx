import { useMemo, useState } from 'react'
import { useAsync, useHotkeys, useNow, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { Booking, PledgeClass, Profile, ProgressItem } from '../lib/types'
import { formatDay, formatDayNum, formatFree, formatRelative, formatSpan, formatTime } from '../lib/time'
import { Button, Dialog } from '../ui/controls'
import { useNextFree, type Free } from './nextFree'

const soon = (f: Free | undefined) => (typeof f === 'number' ? f : Infinity)
const freeText = (f: Free | undefined) =>
  f === undefined ? '' : f === 'error' ? "Couldn't check free time" : f === null ? 'No free time this week' : `Free ${formatFree(f)}`
import { activeGroup, classGroups, type ClassGroup } from './order'
import { ScheduleDialog, type ScheduleMode } from './ScheduleDialog'
import { ConfirmDialog } from './shared'

// One word per state, everywhere in the app.
const STATE_WORD = {
  not_started: 'To book',
  pending: 'Waiting for a reply',
  confirmed: 'Confirmed',
  completed: 'Done',
  exempt: 'Exempt',
} as const

type DialogState =
  | { kind: 'schedule'; mode: ScheduleMode }
  | { kind: 'cancel'; booking: Booking }
  | { kind: 'brother'; id: string }
  | null

/** First name for buttons ("Book Noah"); adds a last initial when two brothers share a first name. */
function callName(full: string, among: ProgressItem[]) {
  const [first, ...rest] = full.split(' ')
  const clash = among.filter((i) => i.brother.full_name.split(' ')[0] === first).length > 1
  return clash && rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const isOpen = (b: Booking) => b.status === 'pending' || b.status === 'confirmed'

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
  const [view, setView] = useState<'home' | 'list'>('home')
  const [dialog, setDialog] = useState<DialogState>(null)
  const now = useNow(30_000)

  const refresh = () => {
    progress.reload()
    bookings.reload()
  }

  const items = useMemo(() => progress.data?.items ?? [], [progress.data])
  const groups = useMemo(() => classGroups(me, classes, items), [me, classes, items])
  const active = activeGroup(groups)
  const bookingById = useMemo(() => new Map((bookings.data ?? []).map((b) => [b.id, b])), [bookings.data])
  const myBusy = useMemo(
    () => (bookings.data ?? []).filter((b) => isOpen(b) && b.slot).map((b) => b.slot!),
    [bookings.data],
  )
  const upcoming = (bookings.data ?? [])
    .filter((b) => isOpen(b) && b.slot && new Date(b.slot.end).getTime() > now)
    .sort((a, b) => a.slot!.start.localeCompare(b.slot!.start))
  const nextBooking = upcoming.find((b) => b.status === 'confirmed')

  // Brothers a pledge can book right now: not started, in a class that is unlocked.
  const bookable = groups
    .filter((g) => !g.locked)
    .flatMap((g) => g.items)
    .filter((i) => i.status === 'not_started')
    .map((i) => i.brother)
  const free = useNextFree(active ? active.items.filter((i) => i.status === 'not_started').map((i) => i.brother.id) : [])
  const toBook = (active?.items ?? []).filter((i) => i.status === 'not_started')
  // Sort by free time only once every brother has answered, so rows don't jump around while loading.
  const allLoaded = toBook.every((i) => free[i.brother.id] !== undefined)
  const bookNext = [...toBook].sort(
    (a, b) =>
      (allLoaded ? soon(free[a.brother.id]) - soon(free[b.brother.id]) : 0) || a.brother.full_name.localeCompare(b.brother.full_name),
  )

  const openBook = (brotherId?: string) =>
    bookable.length && setDialog({ kind: 'schedule', mode: { kind: 'book', brothers: bookable, brotherId } })
  const openReschedule = (b: Booking) =>
    setDialog({ kind: 'schedule', mode: { kind: 'reschedule', booking: b, byBrother: false } })
  useHotkeys({ b: () => openBook(bookNext[0]?.brother.id) }, dialog === null && view === 'home')

  const brotherItem = dialog?.kind === 'brother' ? items.find((i) => i.brother.id === dialog.id) : undefined
  const className = (id: number) => classes.find((c) => c.id === id)?.name ?? `Class ${id}`

  return (
    <>
      <main className="page">
        {progress.error ? (
          <div className="error-text">{progress.error}</div>
        ) : progress.data === null ? (
          <p className="muted">Loading...</p>
        ) : view === 'home' ? (
          <Home
            groups={groups}
            active={active}
            bookNext={bookNext}
            free={free}
            nextBooking={nextBooking}
            waiting={upcoming.find((b) => b.status === 'pending')}
            now={now}
            onBook={openBook}
            onList={() => setView('list')}
            onMessage={onMessage}
            onReschedule={openReschedule}
            onCancel={(b) => setDialog({ kind: 'cancel', booking: b })}
          />
        ) : (
          <Roster
            groups={groups}
            free={free}
            bookingById={bookingById}
            onBack={() => setView('home')}
            onBook={openBook}
            onOpen={(i) => setDialog({ kind: 'brother', id: i.brother.id })}
            onReschedule={openReschedule}
            onMessage={onMessage}
          />
        )}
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
// Home: the next interview, then the few brothers worth booking next
// ---------------------------------------------------------------------------

function Home({
  groups,
  active,
  bookNext,
  free,
  nextBooking,
  waiting,
  now,
  onBook,
  onList,
  onMessage,
  onReschedule,
  onCancel,
}: {
  groups: ClassGroup[]
  active: ClassGroup | undefined
  bookNext: ProgressItem[]
  free: Record<string, Free>
  nextBooking: Booking | undefined
  waiting: Booking | undefined
  now: number
  onBook: (brotherId?: string) => void
  onList: () => void
  onMessage: (userId: string) => void
  onReschedule: (b: Booking) => void
  onCancel: (b: Booking) => void
}) {
  if (!active) {
    return (
      <div className="stack" style={{ gap: 24 }}>
        <h1>
          {groups.length ? (
            <>
              No interviews
              <br />
              <em>to go.</em>
            </>
          ) : (
            <>
              Nobody to
              <br />
              <em>interview yet.</em>
            </>
          )}
        </h1>
        <p className="lede">
          {groups.length
            ? 'Every brother you can interview is done or exempt.'
            : 'No brothers in the classes above yours are active yet.'}
        </p>
      </div>
    )
  }

  const items = active.items
  const done = items.filter((i) => i.status === 'completed').length
  const exempt = items.filter((i) => i.status === 'exempt').length
  const confirmed = items.filter((i) => i.status === 'confirmed').length
  const pending = items.filter((i) => i.status === 'pending').length
  const toBook = items.filter((i) => i.status === 'not_started').length
  const counted = items.length - exempt
  const locked = groups.find((g) => g.locked)
  const left = active.left

  return (
    <div className="split pledge-home">
      <section className="ph-head">
        <h1>
          {left} {left === 1 ? 'interview' : 'interviews'}
          <br />
          <em>to go.</em>
        </h1>
        <p className="lede" style={{ marginTop: 22 }}>
          {active.cls.name}, {plural(items.length, 'brother', 'brothers')}. {confirmed} confirmed, {pending} waiting for a
          reply, {toBook} still to book.
        </p>
        <div
          className="bar"
          style={{ marginTop: 36 }}
          role="img"
          aria-label={`${done} of ${counted} done, ${confirmed + pending} booked`}
        >
          {Array.from({ length: counted }, (_, k) => (
            <i key={k} className={k < done ? 'd' : k < done + confirmed + pending ? 'b' : ''} />
          ))}
        </div>
        <p className="small" style={{ marginTop: 10 }}>
          {done} done · {confirmed + pending} booked{exempt ? ` · ${exempt} exempt, not counted` : ''}
        </p>
      </section>

      <section className="ph-list">
        <div>
          <h2>Book next</h2>
          <div className="list">
            {bookNext.slice(0, 3).map((i, k) => {
              const f = free[i.brother.id]
              return (
                <div className="item" key={i.brother.id}>
                  <div>
                    <b style={{ fontWeight: 600, display: 'block' }}>{i.brother.full_name}</b>
                    <span className="sub">
                      {f === undefined ? 'Checking free time...' : freeText(f)}
                    </span>
                  </div>
                  <Button primary={k === 0} onClick={() => onBook(i.brother.id)} aria-label={`Book ${i.brother.full_name}`}>
                    Book {callName(i.brother.full_name, items)}
                  </Button>
                </div>
              )
            })}
            {bookNext.length === 0 && (
              <div className="empty">Everyone left in {active.cls.name} is booked or waiting for a reply.</div>
            )}
          </div>
          <p className="small" style={{ marginTop: 18 }}>
            <button type="button" className="link" onClick={onList}>
              All {items.length} {active.cls.name} brothers
            </button>
            {locked && (
              <>
                {' '}
                {locked.cls.name} opens when every {active.cls.name} brother is done or exempt.
              </>
            )}
          </p>
        </div>
      </section>

      <aside className="ph-hero">
        {nextBooking?.slot ? (
          <div className="hero">
            <span className="when">Your next interview, {formatRelative(nextBooking.slot.start, now)}</span>
            <div className="time">
              {formatDayNum(nextBooking.slot.start)}
              <br />
              {formatTime(nextBooking.slot.start)}
            </div>
            <p>
              {nextBooking.brother?.full_name}
              <br />
              {nextBooking.location}
            </p>
            <div className="acts">
              <Button size="small" onClick={() => onMessage(nextBooking.brother_id)}>
                Message {nextBooking.brother?.full_name.split(' ')[0]}
              </Button>
              <Button size="small" onClick={() => onReschedule(nextBooking)}>
                Reschedule
              </Button>
              <button type="button" className="link" onClick={() => onCancel(nextBooking)}>
                Cancel interview
              </button>
            </div>
          </div>
        ) : (
          <div className="hero empty">
            <h2>No interview booked yet.</h2>
            <p style={{ marginTop: 8 }}>Pick someone under Book next. They get an email and can confirm or decline.</p>
          </div>
        )}
        {waiting && (
          <p style={{ marginTop: 26 }}>
            <b>{waiting.brother?.full_name}</b> has not replied yet.
            <br />
            <span className="small">
              Requested {formatDayNum(waiting.created_at)} ·{' '}
              <button type="button" className="link" onClick={() => onMessage(waiting.brother_id)}>
                Message {waiting.brother?.full_name.split(' ')[0]}
              </button>
            </span>
          </p>
        )}
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Roster: every brother in a class, grouped by what to do next
// ---------------------------------------------------------------------------

const TO_BOOK_SHOWN = 6

function Roster({
  groups,
  free,
  bookingById,
  onBack,
  onBook,
  onOpen,
  onReschedule,
  onMessage,
}: {
  groups: ClassGroup[]
  free: Record<string, Free>
  bookingById: Map<string, Booking>
  onBack: () => void
  onBook: (brotherId?: string) => void
  onOpen: (i: ProgressItem) => void
  onReschedule: (b: Booking) => void
  onMessage: (userId: string) => void
}) {
  const [classId, setClassId] = useState(() => (activeGroup(groups) ?? groups[0])?.cls.id)
  const [query, setQuery] = useState('')
  const [more, setMore] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const group = groups.find((g) => g.cls.id === classId) ?? groups[0]
  if (!group) return <p className="muted">No brothers to show.</p>

  const q = query.trim().toLowerCase()
  const match = (i: ProgressItem) => !q || i.brother.full_name.toLowerCase().includes(q)
  const when = (i: ProgressItem) => {
    const b = i.booking_id ? bookingById.get(i.booking_id) : undefined
    return b?.slot ? b : undefined
  }
  const byTime = (a: ProgressItem, b: ProgressItem) =>
    (when(a)?.slot?.start ?? '').localeCompare(when(b)?.slot?.start ?? '')
  const booked = group.items.filter((i) => (i.status === 'confirmed' || i.status === 'pending') && match(i)).sort(byTime)
  const allLoaded = group.items.filter((i) => i.status === 'not_started').every((i) => free[i.brother.id] !== undefined)
  const toBook = group.items
    .filter((i) => i.status === 'not_started' && match(i))
    .sort((a, b) => (allLoaded ? soon(free[a.brother.id]) - soon(free[b.brother.id]) : 0) || a.brother.full_name.localeCompare(b.brother.full_name))
  const done = group.items.filter((i) => i.status === 'completed' && match(i)).sort((a, b) => byTime(b, a))
  const exempt = group.items.filter((i) => i.status === 'exempt' && match(i))
  const shownToBook = more || q ? toBook : toBook.slice(0, TO_BOOK_SHOWN)
  const first = toBook[0]

  const row = (i: ProgressItem) => {
    const b = when(i)
    const name = i.brother.full_name
    const short = callName(name, group.items)
    const state =
      i.status === 'completed' ? (
        <span className="done-word">Done</span>
      ) : (
        <span className="state">
          <i className={i.status === 'confirmed' ? 'confirmed' : i.status === 'pending' ? 'waiting' : i.status === 'exempt' ? 'exempt' : 'tobook'} />
          {STATE_WORD[i.status]}
        </span>
      )
    const detail =
      i.status === 'not_started'
        ? freeText(free[i.brother.id])
        : i.status === 'exempt'
          ? (i.exemption_reason ?? '')
          : b?.slot
            ? i.status === 'pending'
              ? `Requested ${formatDayNum(b.created_at)}`
              : `${formatDayNum(b.slot.start)}, ${formatTime(b.slot.start)} · ${b.location}`
            : ''
    return (
      <div className={`item ${i.status === 'completed' || i.status === 'exempt' ? 'done' : ''}`} key={name + i.brother.id}>
        <div className="name-cell">
          <button type="button" className="who-name" onClick={() => onOpen(i)}>
            {name}
          </button>
          <span className="sub-mobile">
            {STATE_WORD[i.status]}
            {detail && ` · ${detail}`}
          </span>
        </div>
        <span className="status">{state}</span>
        <span className="when sub">{detail}</span>
        <div className="acts">
          {i.status === 'not_started' && (
            <Button size="small" primary={i === first} onClick={() => onBook(i.brother.id)} aria-label={`Book ${name}`}>
              Book {short}
            </Button>
          )}
          {i.status === 'confirmed' && b && (
            <Button size="small" onClick={() => onReschedule(b)} aria-label={`Reschedule with ${name}`}>
              Reschedule
            </Button>
          )}
          {i.status === 'pending' && (
            <Button size="small" onClick={() => onMessage(i.brother.id)} aria-label={`Message ${name}`}>
              Message
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="roster">
      <div className="head-row">
        <h1 className="sm">{group.cls.name}</h1>
        <input
          className="search"
          type="search"
          aria-label={`Search ${group.cls.name} brothers`}
          placeholder={`Search ${group.cls.name} brothers`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="tabs" role="tablist">
        {groups.map((g) => (
          <button
            key={g.cls.id}
            type="button"
            role="tab"
            className="tab"
            aria-selected={g.cls.id === group.cls.id}
            disabled={g.locked}
            onClick={() => {
              setClassId(g.cls.id)
              setMore(false)
            }}
          >
            {g.locked
              ? `${g.cls.name}, locked until ${groups[0].cls.name} is done`
              : `${g.cls.name} ${g.finished} of ${g.items.length} done`}
          </button>
        ))}
      </div>

      {booked.length > 0 && (
        <>
          <p className="caps group-head">Booked</p>
          <div className="list">{booked.map(row)}</div>
        </>
      )}
      {toBook.length > 0 && (
        <>
          <p className="caps group-head">To book, {toBook.length}</p>
          <div className="list">{shownToBook.map(row)}</div>
        </>
      )}
      {booked.length + toBook.length === 0 && done.length + exempt.length === 0 && <div className="empty">No one matches.</div>}

      <p className="small" style={{ marginTop: 18 }}>
        {!more && !q && toBook.length > TO_BOOK_SHOWN && (
          <>
            <button type="button" className="link" onClick={() => setMore(true)}>
              {toBook.length - TO_BOOK_SHOWN} more to book
            </button>
            {'  ·  '}
          </>
        )}
        {done.length > 0 && (
          <button type="button" className="link" aria-expanded={showDone || !!q} onClick={() => setShowDone((v) => !v)}>
            {showDone || q ? 'Hide' : 'Show'} {done.length} done
          </button>
        )}
        {done.length > 0 && exempt.length > 0 && '  ·  '}
        {exempt.length > 0 && `${exempt.length} exempt`}
      </p>
      {(showDone || q) && done.length > 0 && <div className="list">{done.map(row)}</div>}
      {(showDone || q) && exempt.length > 0 && <div className="list">{exempt.map(row)}</div>}
      <p style={{ marginTop: 28 }}>
        <button type="button" className="link" onClick={onBack}>
          Back to home
        </button>
      </p>
    </div>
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
  const open = booking && isOpen(booking)
  const bio = profile.data?.bio?.trim()

  return (
    <Dialog title={item.brother.full_name} onClose={onClose} width={480} closeButton>
      <div>
        <div className="small">{className}</div>
        <span className="tag">{STATE_WORD[item.status]}</span>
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
        <Button onClick={onMessage}>Message {item.brother.full_name.split(' ')[0]}</Button>
        {item.status === 'not_started' && (
          <Button primary onClick={onBook}>
            Book {item.brother.full_name.split(' ')[0]}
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

