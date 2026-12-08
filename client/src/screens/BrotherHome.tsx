import { useMemo, useState } from 'react'
import { useAsync, useNow, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { Booking, PledgeClass, Profile } from '../lib/types'
import { addDays, formatDay, formatDayNum, formatRelative, formatTime, overlaps, startOfWeek } from '../lib/time'
import { Button } from '../ui/controls'
import { FreeTime } from './FreeTime'
import type { Tab } from './Home'
import { ScheduleDialog } from './ScheduleDialog'
import { ConfirmDialog, Stats } from './shared'
import { hoursText, weekFreeMs } from './util'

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
  classes,
  tab,
  onTab,
  onMessage,
}: {
  me: Profile
  classes: PledgeClass[]
  tab: Tab
  onTab: (t: Tab) => void
  onMessage: (userId: string) => void
}) {
  const status = useStatus()
  const bookings = useAsync(() => api.bookings(), [me.id])
  const [dialog, setDialog] = useState<DialogState>(null)

  const now = useNow(30_000)
  const all = useMemo(() => bookings.data ?? [], [bookings.data])
  const requests = all.filter((b) => b.status === 'pending' && endMs(b) > now).sort((a, b) => startMs(a) - startMs(b))
  const upcoming = all.filter((b) => b.status === 'confirmed' && endMs(b) > now).sort((a, b) => startMs(a) - startMs(b))

  // Free time for the next three weeks: drives the "Outside your free time" flag and the home summary.
  const weekStart = startOfWeek(new Date(now))
  const avail = useAsync(
    // Pledges can book up to 14 days ahead, from any day of this week.
    () => api.myAvailability(weekStart.toISOString(), addDays(weekStart, 21).toISOString()),
    // Re-read whenever bookings change or the Free time tab is left.
    [weekStart.getTime(), bookings.data, tab],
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

  const freeMs = weekFreeMs(blocks, weekStart)
  const noFreeTime = avail.data !== null && !blocks.some((k) => ms(k.period.end) > now)

  // Which pledges interview this brother: the class directly below, plus anyone who has booked.
  const myClass = classes.find((c) => c.id === me.class_id)
  const below = myClass ? classes.find((c) => c.seq === myClass.seq + 1) : undefined
  const pledges = useAsync(() => (below ? api.profiles({ role: 'pledge', class_id: below.id }) : Promise.resolve([])), [below?.id])
  const roster = useMemo(() => {
    const rank: Record<string, number> = { completed: 3, confirmed: 2, pending: 1 }
    const byPledge = new Map<string, { name: string; best: Booking | null }>()
    for (const p of pledges.data ?? []) byPledge.set(p.id, { name: p.full_name, best: null })
    for (const b of all) {
      if (!(b.status in rank)) continue
      const cur = byPledge.get(b.pledge_id) ?? { name: b.pledge?.full_name ?? 'Unknown', best: null }
      if (!cur.best || rank[b.status] > rank[cur.best.status]) cur.best = b
      byPledge.set(b.pledge_id, cur)
    }
    return [...byPledge.entries()].map(([id, v]) => ({ id, ...v }))
  }, [pledges.data, all])

  const loading = bookings.data === null || (pledges.data === null && !pledges.error)
  const progress = {
    done: roster.filter((r) => r.best?.status === 'completed').length,
    coming: roster.filter((r) => r.best?.status === 'confirmed').length,
    waiting: roster.filter((r) => r.best?.status === 'pending').length,
    notYet: roster.filter((r) => !r.best).length,
    total: roster.length,
  }

  return (
    <>
      <main className="page">
        {bookings.error ? (
          <div className="error-text">{bookings.error}</div>
        ) : loading ? (
          <p className="muted">Loading...</p>
        ) : tab === 'free' ? (
          <FreeTime bookings={all} now={now} />
        ) : tab === 'progress' ? (
          <BrotherProgress
            roster={roster}
            progress={progress}
            className={below?.name}
            now={now}
            onTab={onTab}
            onMessage={onMessage}
            onComplete={complete}
            onReschedule={(b) => setDialog({ kind: 'reschedule', booking: b })}
            onCancel={(b) => setDialog({ kind: 'cancel', booking: b })}
          />
        ) : (
          <div className="split">
            <section>
              <h1>
                {requests.length === 0 && noFreeTime ? (
                  <>
                    Nothing to
                    <br />
                    <em>answer yet.</em>
                  </>
                ) : requests.length === 0 ? (
                  <>
                    No requests
                    <br />
                    <em>right now.</em>
                  </>
                ) : (
                  <>
                    {requests.length} {requests.length === 1 ? 'request' : 'requests'}
                    <br />
                    <em>to answer.</em>
                  </>
                )}
              </h1>
              <p className="lede" style={{ marginTop: 18 }}>
                {requests.length === 0 && noFreeTime
                  ? "Pledges can only book you inside your free time, and you haven't added any. Add some so they can ask."
                  : requests.length === 0
                    ? "When a pledge asks for a time, it shows up here. You'll get an email too."
                    : 'Confirming books the time and emails the pledge.'}
              </p>
              {requests.length === 0 && noFreeTime && (
                <Button primary style={{ marginTop: 28 }} onClick={() => onTab('free')}>
                  Add free time
                </Button>
              )}

              {requests.length > 0 && (
                <div className="list roomy" style={{ marginTop: 24 }}>
                  {requests.map((b) => {
                    const flag = flagFor(b)
                    const name = b.pledge?.full_name ?? 'Unknown'
                    return (
                      <div className="item stacked" key={b.id}>
                        <div>
                          <b className="big-name">{name}</b>
                          <span className="sub">
                            {b.slot && `${formatDayNum(b.slot.start)} · ${formatTime(b.slot.start)}`} · {b.location}
                          </span>
                          {flag && <div className="flag">{flag}</div>}
                        </div>
                        <div className="acts">
                          <Button primary onClick={() => confirm(b)} aria-label={`Confirm ${name}`}>
                            Confirm
                          </Button>
                          <Button onClick={() => setDialog({ kind: 'decline', booking: b })} aria-label={`Decline ${name}`}>
                            Decline
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {requests.length === 0 && progress.total > 0 && (
                <div className="summary-line">
                  <b>
                    {progress.done} of {progress.total} pledges are done.
                  </b>
                  <p className="small">
                    {progress.coming} coming up
                    {progress.notYet ? `, ${progress.notYet} ${progress.notYet === 1 ? "hasn't" : "haven't"} asked yet` : ''}.{' '}
                    <button type="button" className="link" onClick={() => onTab('progress')}>
                      See Progress
                    </button>
                  </p>
                </div>
              )}
            </section>

            <aside>
              {upcoming[0]?.slot ? (
                <div className="hero">
                  <span className="when">Your next interview, {formatRelative(upcoming[0].slot.start, now)}</span>
                  <div className="time">
                    {formatDayNum(upcoming[0].slot.start)}
                    <br />
                    {formatTime(upcoming[0].slot.start)}
                  </div>
                  <p>
                    {upcoming[0].pledge?.full_name}
                    <br />
                    {upcoming[0].location}
                  </p>
                  <div className="acts">
                    <Button size="small" onClick={() => onMessage(upcoming[0].pledge_id)}>
                      Message {firstName(upcoming[0].pledge)}
                    </Button>
                    {startMs(upcoming[0]) <= now ? (
                      <Button size="small" onClick={() => complete(upcoming[0])}>
                        Mark done
                      </Button>
                    ) : (
                      <Button size="small" onClick={() => setDialog({ kind: 'reschedule', booking: upcoming[0] })}>
                        Reschedule
                      </Button>
                    )}
                    {startMs(upcoming[0]) > now && (
                      <button type="button" className="link" onClick={() => setDialog({ kind: 'cancel', booking: upcoming[0] })}>
                        Cancel interview
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="hero empty">
                  <h2>No interview booked yet.</h2>
                  <p style={{ marginTop: 8 }}>Confirmed interviews show up here.</p>
                </div>
              )}
              {!noFreeTime && (
                <div className="mini">
                  <b>{hoursText(freeMs)} free this week</b>
                  <p className="small">
                    Pledges can only book inside these times.{' '}
                    <button type="button" className="link" onClick={() => onTab('free')}>
                      Edit free time
                    </button>
                  </p>
                </div>
              )}
            </aside>
          </div>
        )}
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
// Progress: how many pledges have interviewed you, and who is left
// ---------------------------------------------------------------------------

const SHOWN_DONE = 3

function BrotherProgress({
  roster,
  progress,
  className,
  now,
  onTab,
  onMessage,
  onComplete,
  onReschedule,
  onCancel,
}: {
  roster: { id: string; name: string; best: Booking | null }[]
  progress: { done: number; coming: number; waiting: number; notYet: number; total: number }
  className: string | undefined
  now: number
  onTab: (t: Tab) => void
  onMessage: (userId: string) => void
  onComplete: (b: Booking) => void
  onReschedule: (b: Booking) => void
  onCancel: (b: Booking) => void
}) {
  const [showAllDone, setShowAllDone] = useState(false)
  const withStatus = (s: Booking['status']) =>
    roster.filter((r) => r.best?.status === s).sort((a, b) => startMs(a.best!) - startMs(b.best!))
  const coming = withStatus('confirmed')
  const waiting = withStatus('pending')
  const done = withStatus('completed').reverse()
  const notYet = roster.filter((r) => !r.best).sort((a, b) => a.name.localeCompare(b.name))
  const shownDone = showAllDone ? done : done.slice(0, SHOWN_DONE)

  if (roster.length === 0) {
    return (
      <div className="roster progress">
        <h1 className="m">
          No pledges
          <br />
          <em>yet.</em>
        </h1>
        <p className="lede" style={{ marginTop: 16 }}>
          Pledges who interview you will show up here.
        </p>
      </div>
    )
  }

  return (
    <div className="roster progress">
      <h1 className="m">
        {progress.done} of {progress.total}
        <br />
        <em>pledges done.</em>
      </h1>
      <p className="lede" style={{ marginTop: 16 }}>
        {className ? `${className}, the pledges who interview you.` : 'The pledges who interview you.'}
      </p>

      <Stats
        items={[
          { tone: 'done', n: progress.done, label: 'Done' },
          { tone: 'booked', n: progress.coming, label: 'Coming up' },
          { tone: 'waiting', n: progress.waiting, label: 'Waiting for you', sub: progress.waiting ? 'Answer on Home' : undefined },
          { tone: 'todo', n: progress.notYet, label: "Haven't asked yet" },
        ]}
        bar={[progress.done, progress.coming, progress.waiting, progress.notYet]}
        barLabel={`${progress.done} done, ${progress.coming} coming up, ${progress.waiting} waiting for you, ${progress.notYet} haven't asked yet`}
      />

      {waiting.length > 0 && (
        <section className="sec">
          <h2>
            Waiting for you<span className="cnt">{waiting.length}</span>
          </h2>
          <div className="list">
            {waiting.map((r) => (
              <div className="item plain-row" key={r.id}>
                <b className="nm">{r.name}</b>
                <span className="sub">
                  {r.best!.slot && `${formatDayNum(r.best!.slot.start)} · ${formatTime(r.best!.slot.start)}`}
                </span>
                <div className="acts links">
                  <button type="button" className="link" onClick={() => onTab('home')}>
                    Answer
                  </button>
                  <button type="button" className="link" onClick={() => onMessage(r.id)}>
                    Message
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {coming.length > 0 && (
        <section className="sec">
          <h2>
            Coming up<span className="cnt">{coming.length}</span>
          </h2>
          <div className="list">
            {coming.map((r) => {
              const b = r.best!
              const started = startMs(b) <= now
              return (
                <div className="item plain-row" key={r.id}>
                  <b className="nm">{r.name}</b>
                  <span className="sub">
                    {b.slot && `${formatDayNum(b.slot.start)} · ${formatTime(b.slot.start)}`} · {b.location}
                  </span>
                  <div className="acts links">
                    {started && (
                      <button type="button" className="link" onClick={() => onComplete(b)}>
                        Mark done
                      </button>
                    )}
                    <button type="button" className="link" onClick={() => onMessage(r.id)}>
                      Message
                    </button>
                    {!started && (
                      <>
                        <button type="button" className="link" onClick={() => onReschedule(b)}>
                          Reschedule
                        </button>
                        <button type="button" className="link" onClick={() => onCancel(b)}>
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {done.length > 0 && (
        <section className="sec">
          <h2>
            Done<span className="cnt">{done.length}</span>
          </h2>
          <div className="list">
            {shownDone.map((r) => (
              <div className="item plain-row" key={r.id}>
                <b className="nm">{r.name}</b>
                <span className="state">
                  <i className="done" />
                  Done
                </span>
                <span className="sub">{r.best!.slot && formatDayNum(r.best!.slot.start)}</span>
              </div>
            ))}
          </div>
          {done.length > SHOWN_DONE && (
            <button type="button" className="link" style={{ marginTop: 14 }} aria-expanded={showAllDone} onClick={() => setShowAllDone((v) => !v)}>
              {showAllDone ? 'Show fewer' : `Show ${done.length - SHOWN_DONE} more done`}
            </button>
          )}
        </section>
      )}

      {notYet.length > 0 && (
        <section className="sec">
          <h2>
            {notYet.length === 1 ? "Hasn't" : "Haven't"} asked yet<span className="cnt">{notYet.length}</span>
          </h2>
          <div className="list">
            {notYet.map((r) => (
              <div className="item plain-row" key={r.id}>
                <b className="nm">{r.name}</b>
                <span className="state">
                  <i className="tobook" />
                  Not asked
                </span>
                <div className="acts links">
                  <button type="button" className="link" onClick={() => onMessage(r.id)}>
                    Message
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
