import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  adminProfile,
  brotherProfile,
  hoursFromNow,
  ids,
  loginAs,
  makeBooking,
  makeProfile,
  pgRange,
  pledgeProfile,
} from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, userDb } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)
vi.mock('../src/lib/notify.js', () => ({ notifyBooking: vi.fn(), revokeActionTokens: vi.fn() }))

const { notifyBooking, revokeActionTokens } = await import('../src/lib/notify.js')

const people = [
  { id: ids.pledge, full_name: 'Pat Pledge', avatar_path: null, class_id: 1 },
  { id: ids.brother, full_name: 'Bob Brother', avatar_path: null, class_id: 0 },
]

beforeEach(() => {
  resetSupabase()
  vi.mocked(notifyBooking).mockReset()
  vi.mocked(revokeActionTokens).mockReset()
})

/** Every `profiles` query after the auth lookup. */
const profileQueries = () => admin.queriesFor('profiles').slice(1)

describe('GET /api/bookings', () => {
  it("lists the caller's bookings with people attached and slots parsed", async () => {
    const headers = loginAs(pledgeProfile())
    const b = makeBooking({ slot: pgRange('2026-12-01 15:00:00+00', '2026-12-01 16:00:00+00') })
    userDb.on('bookings', { data: [b] })
    admin.on('profiles', { data: people })

    const res = await call('/bookings', { headers })

    expect(res.status).toBe(200)
    expect(res.body).toEqual([
      {
        ...b,
        slot: { start: '2026-12-01T15:00:00.000Z', end: '2026-12-01T16:00:00.000Z' },
        pledge: people[0],
        brother: people[1],
      },
    ])
    const [q] = userDb.queriesFor('bookings')
    expect(q.ops).toContainEqual(['or', [`pledge_id.eq.${ids.pledge},brother_id.eq.${ids.pledge}`]])
    expect(q.ops).toContainEqual(['order', ['slot', { ascending: true }]])
    expect(profileQueries()[0].ops).toContainEqual(['in', ['id', [ids.pledge, ids.brother]]])
  })

  it('skips the people lookup when there are no bookings', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('bookings', { data: [] })
    const res = await call('/bookings', { headers })
    expect(res.body).toEqual([])
    expect(profileQueries()).toHaveLength(0)
  })

  it('applies status, participant and time filters', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('bookings', { data: [] })
    await call(
      `/bookings?status=pending,confirmed&pledge_id=${ids.pledge}&brother_id=${ids.brother}&from=2026-12-01T00:00:00Z`,
      { headers },
    )
    const [q] = userDb.queriesFor('bookings')
    expect(q.ops).toContainEqual(['in', ['status', ['pending', 'confirmed']]])
    expect(q.ops).toContainEqual(['eq', ['pledge_id', ids.pledge]])
    expect(q.ops).toContainEqual(['eq', ['brother_id', ids.brother]])
    expect(q.ops).toContainEqual(['overlaps', ['slot', '[2026-12-01T00:00:00.000Z,9999-12-31T00:00:00.000Z)']])
  })

  it('400s for an unknown status', async () => {
    const res = await call('/bookings?status=pending,bogus', { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(400)
  })

  it('403s all=true for non-admins', async () => {
    const res = await call('/bookings?all=true', { headers: loginAs(brotherProfile()) })
    expect(res.status).toBe(403)
  })

  it('lets admins list every booking', async () => {
    const headers = loginAs(adminProfile())
    userDb.on('bookings', { data: [] })
    const res = await call('/bookings?all=true', { headers })
    expect(res.status).toBe(200)
    expect(userDb.op('bookings', 'or')).toHaveLength(0)
  })
})

describe('GET /api/bookings/:id', () => {
  it('returns the presented booking', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('bookings', { data: makeBooking() })
    admin.on('profiles', { data: people })
    const res = await call(`/bookings/${ids.booking}`, { headers })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ id: ids.booking, pledge: people[0], brother: people[1] })
  })

  it('404s when not visible', async () => {
    const res = await call(`/bookings/${ids.booking}`, { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(404)
    expect(res.body.error.message).toBe('Booking not found')
  })
})

describe('GET /api/bookings/:id/events', () => {
  it('returns history after an RLS access check', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('bookings', { data: { id: ids.booking } })
    const events = [{ id: 1, status: 'pending', created_at: 't' }]
    admin.on('booking_events', { data: events })
    const res = await call(`/bookings/${ids.booking}/events`, { headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual(events)
    expect(admin.opArgs('booking_events', 'eq')).toEqual([['booking_id', ids.booking]])
  })

  it("404s without touching events when the caller can't see the booking", async () => {
    const res = await call(`/bookings/${ids.booking}/events`, { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(404)
    expect(admin.queriesFor('booking_events')).toHaveLength(0)
  })
})

describe('POST /api/bookings', () => {
  const start = hoursFromNow(24)
  const end = hoursFromNow(25)
  const body = { brother_id: ids.brother, start, end, location: ' Library ' }

  /** Queue the happy path up to (and optionally including) the insert. */
  function queue(o: { brother?: unknown; exempt?: unknown; existing?: unknown[]; blocks?: unknown[]; overlap?: unknown[] } = {}) {
    admin.on('profiles', { data: 'brother' in o ? o.brother : { id: ids.brother, role: 'brother', active: true } })
    admin.on('interview_exemptions', { data: o.exempt ?? null })
    admin.on('bookings', { data: o.existing ?? [] })
    admin.on('availability_blocks', { data: o.blocks ?? [{ id: ids.block }] })
    admin.on('bookings', { data: o.overlap ?? [] })
  }

  it('creates a pending booking, records the event, and emails the brother', async () => {
    const headers = loginAs(pledgeProfile())
    queue()
    const created = makeBooking({ slot: pgRange(start, end) })
    admin.on('bookings', { data: created })
    admin.on('profiles', { data: people })

    const res = await call('/bookings', { method: 'POST', headers, body })

    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ id: ids.booking, status: 'pending', slot: { start, end }, pledge: people[0] })
    expect(admin.op('bookings', 'insert')).toEqual([
      { pledge_id: ids.pledge, brother_id: ids.brother, slot: `[${start},${end})`, location: 'Library', status: 'pending' },
    ])
    expect(admin.op('booking_events', 'insert')).toEqual([{ booking_id: ids.booking, status: 'pending' }])
    expect(notifyBooking).toHaveBeenCalledWith('booking_requested', created, ids.pledge)

    // duplicate check covers open and completed bookings
    expect(admin.queriesFor('bookings')[0].ops).toContainEqual(['in', ['status', ['pending', 'confirmed', 'completed']]])
  })

  it('403s for brothers', async () => {
    const res = await call('/bookings', { method: 'POST', headers: loginAs(brotherProfile()), body })
    expect(res.status).toBe(403)
  })

  it.each([
    ['in the past', { start: hoursFromNow(-2), end: hoursFromNow(-1) }, 'Interview must start in the future'],
    ['longer than 4 hours', { start: hoursFromNow(24), end: hoursFromNow(28.5) }, 'Interviews can be at most 4 hours'],
    ['start after end', { start: hoursFromNow(25), end: hoursFromNow(24) }, 'start must be before end'],
  ])('400s for a slot %s', async (_label, slot, message) => {
    const res = await call('/bookings', { method: 'POST', headers: loginAs(pledgeProfile()), body: { ...body, ...slot } })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe(message)
    expect(admin.queriesFor('bookings')).toHaveLength(0)
  })

  it('allows exactly 4 hours', async () => {
    const headers = loginAs(pledgeProfile())
    queue()
    admin.on('bookings', { data: makeBooking() })
    admin.on('profiles', { data: people })
    const s = hoursFromNow(24)
    const e = new Date(new Date(s).getTime() + 4 * 3600_000).toISOString()
    const res = await call('/bookings', { method: 'POST', headers, body: { ...body, start: s, end: e } })
    expect(res.status).toBe(201)
  })

  it.each([
    [{ ...body, location: '   ' }],
    [{ ...body, location: 'x'.repeat(201) }],
    [{ ...body, brother_id: 'nope' }],
    [{ ...body, start: 'tomorrow' }],
  ])('400s for invalid body %#', async (b) => {
    const res = await call('/bookings', { method: 'POST', headers: loginAs(pledgeProfile()), body: b })
    expect(res.status).toBe(400)
  })

  it('404s for an unknown brother', async () => {
    const headers = loginAs(pledgeProfile())
    queue({ brother: null })
    const res = await call('/bookings', { method: 'POST', headers, body })
    expect(res.status).toBe(404)
    expect(res.body.error.message).toBe('Brother not found')
  })

  it.each([
    ['a pledge', { id: ids.brother, role: 'pledge', active: true }],
    ['an inactive brother', { id: ids.brother, role: 'brother', active: false }],
  ])('400s when booking %s', async (_label, brother) => {
    const headers = loginAs(pledgeProfile())
    queue({ brother })
    const res = await call('/bookings', { method: 'POST', headers, body })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('You can only book active brothers')
  })

  it('409s when exempt from this brother', async () => {
    const headers = loginAs(pledgeProfile())
    queue({ exempt: { pledge_id: ids.pledge } })
    const res = await call('/bookings', { method: 'POST', headers, body })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe('You are exempt from interviewing this brother')
  })

  it.each([
    ['completed', 'You have already interviewed this brother'],
    ['pending', 'You already have an open booking with this brother — reschedule it instead'],
  ])('409s when a %s booking already exists', async (status, message) => {
    const headers = loginAs(pledgeProfile())
    queue({ existing: [{ id: ids.booking2, status }] })
    const res = await call('/bookings', { method: 'POST', headers, body })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe(message)
  })

  it("409s outside the brother's availability", async () => {
    const headers = loginAs(pledgeProfile())
    queue({ blocks: [] })
    const res = await call('/bookings', { method: 'POST', headers, body })
    expect(res.status).toBe(409)
    expect(admin.op('bookings', 'insert')).toHaveLength(0)
  })

  it('409s when either participant is already booked then', async () => {
    const headers = loginAs(pledgeProfile())
    queue({ overlap: [{ id: ids.booking2 }] })
    const res = await call('/bookings', { method: 'POST', headers, body })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe('That time overlaps another interview')
    expect(admin.op('bookings', 'insert')).toHaveLength(0)
  })

  it('409s when the insert hits the DB exclusion constraint (race)', async () => {
    const headers = loginAs(pledgeProfile())
    queue()
    admin.on('bookings', { error: { code: '23P01', message: 'exclusion' } })
    const res = await call('/bookings', { method: 'POST', headers, body })
    expect(res.status).toBe(409)
    expect(notifyBooking).not.toHaveBeenCalled()
  })
})

describe('POST /api/bookings/:id/confirm and /decline', () => {
  it.each([
    ['confirm', 'confirmed', 'booking_confirmed'],
    ['decline', 'declined', 'booking_declined'],
  ])('%s: the brother responds to a pending request', async (action, status, email) => {
    const headers = loginAs(brotherProfile())
    admin.on('bookings', { data: makeBooking() }, { data: makeBooking({ status }) })
    admin.on('profiles', { data: people })

    const res = await call(`/bookings/${ids.booking}/${action}`, { method: 'POST', headers })

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ status, brother: people[1] })
    expect(notifyBooking).toHaveBeenCalledWith(email, expect.anything(), ids.brother)
  })

  it('403s for the pledge', async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('bookings', { data: makeBooking() })
    const res = await call(`/bookings/${ids.booking}/confirm`, { method: 'POST', headers })
    expect(res.status).toBe(403)
  })

  it('409s when not pending', async () => {
    const headers = loginAs(brotherProfile())
    admin.on('bookings', { data: makeBooking({ status: 'cancelled' }) }, { data: null })
    const res = await call(`/bookings/${ids.booking}/decline`, { method: 'POST', headers })
    expect(res.status).toBe(409)
  })

  it('404s for an unknown booking', async () => {
    const res = await call(`/bookings/${ids.booking}/confirm`, { method: 'POST', headers: loginAs(brotherProfile()) })
    expect(res.status).toBe(404)
  })
})

describe('POST /api/bookings/:id/cancel', () => {
  it.each([
    ['the pledge', pledgeProfile()],
    ['the brother', brotherProfile()],
    ['an admin', adminProfile()],
  ])('lets %s cancel an open booking', async (_label, who) => {
    const headers = loginAs(who)
    admin.on('bookings', { data: makeBooking({ status: 'confirmed' }) }, { data: makeBooking({ status: 'cancelled' }) })
    admin.on('profiles', { data: people })

    const res = await call(`/bookings/${ids.booking}/cancel`, { method: 'POST', headers })

    expect(res.status).toBe(200)
    expect(res.body.status).toBe('cancelled')
    expect(admin.queriesFor('bookings')[1].ops).toContainEqual(['in', ['status', ['pending', 'confirmed']]])
    expect(revokeActionTokens).toHaveBeenCalledWith(ids.booking)
    expect(notifyBooking).toHaveBeenCalledWith('booking_cancelled', expect.anything(), who.id)
  })

  it('403s for an unrelated member', async () => {
    const headers = loginAs(makeProfile({ id: ids.other, role: 'brother' }))
    admin.on('bookings', { data: makeBooking() })
    const res = await call(`/bookings/${ids.booking}/cancel`, { method: 'POST', headers })
    expect(res.status).toBe(403)
    expect(admin.op('bookings', 'update')).toHaveLength(0)
  })

  it('409s when already closed', async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('bookings', { data: makeBooking({ status: 'declined' }) }, { data: null })
    const res = await call(`/bookings/${ids.booking}/cancel`, { method: 'POST', headers })
    expect(res.status).toBe(409)
  })
})

describe('POST /api/bookings/:id/complete', () => {
  const started = () => makeBooking({ status: 'confirmed', slot: pgRange(hoursFromNow(-1), hoursFromNow(0)) })

  it.each([
    ['the brother', brotherProfile()],
    ['an admin', adminProfile()],
  ])('lets %s complete a started confirmed interview without emailing', async (_label, who) => {
    const headers = loginAs(who)
    admin.on('bookings', { data: started() }, { data: { ...started(), status: 'completed' } })
    admin.on('profiles', { data: people })

    const res = await call(`/bookings/${ids.booking}/complete`, { method: 'POST', headers })

    expect(res.status).toBe(200)
    expect(res.body.status).toBe('completed')
    expect(admin.queriesFor('bookings')[1].ops).toContainEqual(['in', ['status', ['confirmed']]])
    expect(notifyBooking).not.toHaveBeenCalled()
  })

  it('403s for the pledge', async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('bookings', { data: started() })
    const res = await call(`/bookings/${ids.booking}/complete`, { method: 'POST', headers })
    expect(res.status).toBe(403)
  })

  it("409s when the interview hasn't started", async () => {
    const headers = loginAs(brotherProfile())
    admin.on('bookings', { data: makeBooking({ status: 'confirmed' }) })
    const res = await call(`/bookings/${ids.booking}/complete`, { method: 'POST', headers })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe('This interview hasn’t started yet')
  })

  it('409s when not confirmed', async () => {
    const headers = loginAs(brotherProfile())
    admin.on('bookings', { data: { ...started(), status: 'pending' } }, { data: null })
    const res = await call(`/bookings/${ids.booking}/complete`, { method: 'POST', headers })
    expect(res.status).toBe(409)
  })
})

describe('POST /api/bookings/:id/reschedule', () => {
  const start = hoursFromNow(48)
  const end = hoursFromNow(49)
  const old = (o: Record<string, unknown> = {}) => makeBooking({ status: 'confirmed', ...o })
  const created = (o: Record<string, unknown> = {}) =>
    makeBooking({ id: ids.booking2, slot: pgRange(start, end), rescheduled_from: ids.booking, ...o })

  it('pledge: requires availability, cancels the old booking, creates a pending one', async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('availability_blocks', { data: [{ id: ids.block }] })
    admin.on(
      'bookings',
      { data: old() }, // getBooking
      { data: [] }, // overlap
      { data: old({ status: 'cancelled' }) }, // transition
      { data: created() }, // insert
    )
    admin.on('profiles', { data: people })

    const res = await call(`/bookings/${ids.booking}/reschedule`, { method: 'POST', headers, body: { start, end } })

    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ id: ids.booking2, rescheduled_from: ids.booking })
    expect(admin.queriesFor('availability_blocks')).toHaveLength(1)
    expect(admin.opArgs('bookings', 'neq')).toEqual([['id', ids.booking]])
    expect(admin.op('bookings', 'update')[0]).toMatchObject({ status: 'cancelled' })
    expect(admin.op('bookings', 'insert')).toEqual([
      {
        pledge_id: ids.pledge,
        brother_id: ids.brother,
        slot: `[${start},${end})`,
        location: 'Library',
        status: 'pending',
        rescheduled_from: ids.booking,
        responded_at: null,
      },
    ])
    expect(admin.op('booking_events', 'insert')).toEqual([
      { booking_id: ids.booking, status: 'cancelled' },
      { booking_id: ids.booking2, status: 'pending' },
    ])
    // the cancel itself is silent; only the reschedule email goes out
    expect(notifyBooking).toHaveBeenCalledOnce()
    expect(notifyBooking).toHaveBeenCalledWith('booking_rescheduled', created(), ids.pledge)
  })

  it('brother: skips the availability check and auto-confirms, with a new location', async () => {
    const headers = loginAs(brotherProfile())
    admin.on(
      'bookings',
      { data: old({ status: 'pending' }) },
      { data: [] },
      { data: old({ status: 'cancelled' }) },
      { data: created({ status: 'confirmed', location: 'Cafe' }) },
    )
    admin.on('profiles', { data: people })
    const res = await call(`/bookings/${ids.booking}/reschedule`, {
      method: 'POST',
      headers,
      body: { start, end, location: ' Cafe ' },
    })
    expect(res.status).toBe(201)
    expect(admin.queriesFor('availability_blocks')).toHaveLength(0)
    expect(admin.op('bookings', 'insert')[0]).toMatchObject({
      status: 'confirmed',
      location: 'Cafe',
      responded_at: expect.any(String),
    })
    expect(notifyBooking).toHaveBeenCalledWith('booking_rescheduled', expect.anything(), ids.brother)
  })

  it('403s for non-participants, including admins', async () => {
    const headers = loginAs(adminProfile())
    admin.on('bookings', { data: old() })
    const res = await call(`/bookings/${ids.booking}/reschedule`, { method: 'POST', headers, body: { start, end } })
    expect(res.status).toBe(403)
  })

  it.each(['declined', 'cancelled', 'completed', 'expired'])('409s for a %s booking', async (status) => {
    const headers = loginAs(pledgeProfile())
    admin.on('bookings', { data: old({ status }) })
    const res = await call(`/bookings/${ids.booking}/reschedule`, { method: 'POST', headers, body: { start, end } })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe(`Cannot reschedule a ${status} booking`)
  })

  it('400s for a slot in the past', async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('bookings', { data: old() })
    const res = await call(`/bookings/${ids.booking}/reschedule`, {
      method: 'POST',
      headers,
      body: { start: hoursFromNow(-2), end: hoursFromNow(-1) },
    })
    expect(res.status).toBe(400)
  })

  it('409s on overlap without cancelling the original', async () => {
    const headers = loginAs(brotherProfile())
    admin.on('bookings', { data: old() }, { data: [{ id: 'x' }] })
    const res = await call(`/bookings/${ids.booking}/reschedule`, { method: 'POST', headers, body: { start, end } })
    expect(res.status).toBe(409)
    expect(admin.op('bookings', 'update')).toHaveLength(0)
  })

  it('rolls the original back when creating the new booking fails', async () => {
    const headers = loginAs(brotherProfile())
    admin.on(
      'bookings',
      { data: old() },
      { data: [] },
      { data: old({ status: 'cancelled' }) },
      { error: { code: '23P01', message: 'exclusion' } }, // insert fails
      { data: null }, // rollback update
    )

    const res = await call(`/bookings/${ids.booking}/reschedule`, { method: 'POST', headers, body: { start, end } })

    expect(res.status).toBe(409)
    const updates = admin.op('bookings', 'update')
    expect(updates[1]).toEqual({ status: 'confirmed' })
    expect(admin.op('booking_events', 'insert')).toEqual([
      { booking_id: ids.booking, status: 'cancelled' },
      { booking_id: ids.booking, status: 'confirmed' },
    ])
    expect(notifyBooking).not.toHaveBeenCalled()
  })
})
