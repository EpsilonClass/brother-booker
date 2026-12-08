import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { addAvailability, createMember, insertBooking, missingId, must, service, slot } from './helpers/db.js'

/** A brother with availability on day 2, 10:00–14:00 UTC, and a pledge. */
async function setup() {
  const brother = await createMember({ role: 'brother' })
  const pledge = await createMember()
  await addAvailability(brother.id, slot(2, 10, 4))
  return { brother, pledge }
}

async function book(pledge: { headers: object }, brotherId: string, s = slot(2, 11)) {
  return call('/bookings', { method: 'POST', headers: pledge.headers as never, body: { brother_id: brotherId, ...s, location: 'Library' } })
}

const events = async (bookingId: string) =>
  (await must(service.from('booking_events').select('status').eq('booking_id', bookingId).order('id'))).map(
    (e: { status: string }) => e.status,
  )

describe('POST /api/bookings', () => {
  it('creates a pending booking and records the event', async () => {
    const { brother, pledge } = await setup()
    const res = await book(pledge, brother.id)

    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({
      status: 'pending',
      slot: slot(2, 11),
      location: 'Library',
      pledge: { id: pledge.id },
      brother: { id: brother.id },
    })
    expect(await events(res.body.id)).toEqual(['pending'])
  })

  // MISMATCH: notify.ts inserts action 'confirm', but action_tokens has
  // check (action in ('accept', 'decline')). The insert fails, the error is swallowed,
  // and the brother never gets the request email.
  it('creates confirm/decline action tokens for the request email', async () => {
    const { brother, pledge } = await setup()
    const res = await book(pledge, brother.id)
    const tokens = await must(service.from('action_tokens').select('action').eq('booking_id', res.body.id))
    expect(tokens).toHaveLength(2)
  })

  // MISMATCH: notify.ts logs kinds like 'booking_requested', but email_log only allows
  // 'request', 'confirmation', 'decline', 'cancel', 'reminder_day', 'reminder_hour'.
  it('logs the sent email in email_log', async () => {
    const { brother, pledge } = await setup()
    const res = await book(pledge, brother.id)
    await call(`/bookings/${res.body.id}/confirm`, { method: 'POST', headers: brother.headers })
    const log = await must(service.from('email_log').select('recipient_id').eq('booking_id', res.body.id))
    expect(log.length).toBeGreaterThan(0)
  })

  it("409s outside the brother's availability", async () => {
    const { brother, pledge } = await setup()
    const res = await book(pledge, brother.id, slot(2, 13, 2)) // runs past 14:00
    expect(res.status).toBe(409)
  })

  it('409s when the brother is already booked at that time', async () => {
    const { brother, pledge } = await setup()
    const pledge2 = await createMember()
    expect((await book(pledge, brother.id)).status).toBe(201)
    const res = await book(pledge2, brother.id, { start: slot(2, 11).start, end: slot(2, 12).end })
    expect(res.status).toBe(409)
  })

  it('409s on a second open booking with the same brother', async () => {
    const { brother, pledge } = await setup()
    await book(pledge, brother.id)
    const res = await book(pledge, brother.id, slot(2, 13))
    expect(res.status).toBe(409)
  })

  it('409s when exempt from the brother', async () => {
    const { brother, pledge } = await setup()
    await must(service.from('interview_exemptions').insert({ pledge_id: pledge.id, brother_id: brother.id, reason: 'x' }))
    expect((await book(pledge, brother.id)).status).toBe(409)
  })

  it('403s for brothers', async () => {
    const { brother } = await setup()
    const other = await createMember({ role: 'brother' })
    expect((await book(other, brother.id)).status).toBe(403)
  })
})

describe('booking lifecycle', () => {
  it('brother confirms; only participants and admins can see it', async () => {
    const { brother, pledge } = await setup()
    const stranger = await createMember({ role: 'brother' })
    const admin = await createMember({ role: 'brother', admin: true })
    const { body } = await book(pledge, brother.id)

    expect((await call(`/bookings/${body.id}/confirm`, { method: 'POST', headers: pledge.headers })).status).toBe(403)
    const res = await call(`/bookings/${body.id}/confirm`, { method: 'POST', headers: brother.headers })
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('confirmed')
    expect(res.body.responded_at).toEqual(expect.any(String))
    expect(await events(body.id)).toEqual(['pending', 'confirmed'])

    expect((await call(`/bookings/${body.id}`, { headers: pledge.headers })).status).toBe(200)
    expect((await call(`/bookings/${body.id}`, { headers: stranger.headers })).status).toBe(404)
    expect((await call(`/bookings/${body.id}/events`, { headers: stranger.headers })).status).toBe(404)

    const all = await call(`/bookings?all=true&brother_id=${brother.id}`, { headers: admin.headers })
    expect(all.body.map((b: { id: string }) => b.id)).toEqual([body.id])
  })

  it("lists only the caller's bookings and filters by status", async () => {
    const { brother, pledge } = await setup()
    const { body } = await book(pledge, brother.id)
    const mine = await call('/bookings?status=pending', { headers: pledge.headers })
    expect(mine.body.map((b: { id: string }) => b.id)).toEqual([body.id])
    expect((await call('/bookings?status=confirmed', { headers: pledge.headers })).body).toEqual([])
  })

  it('declining frees the pair to book again', async () => {
    const { brother, pledge } = await setup()
    const { body } = await book(pledge, brother.id)
    expect((await call(`/bookings/${body.id}/decline`, { method: 'POST', headers: brother.headers })).body.status).toBe(
      'declined',
    )
    expect((await book(pledge, brother.id)).status).toBe(201)
  })

  it('cancel frees the slot for someone else', async () => {
    const { brother, pledge } = await setup()
    const pledge2 = await createMember()
    const { body } = await book(pledge, brother.id)
    const res = await call(`/bookings/${body.id}/cancel`, { method: 'POST', headers: pledge.headers })
    expect(res.body.status).toBe('cancelled')
    expect((await book(pledge2, brother.id)).status).toBe(201)
    expect((await call(`/bookings/${body.id}/cancel`, { method: 'POST', headers: pledge.headers })).status).toBe(409)
  })

  it('pledge reschedule: old cancelled, new pending and linked', async () => {
    const { brother, pledge } = await setup()
    const { body: old } = await book(pledge, brother.id)
    const res = await call(`/bookings/${old.id}/reschedule`, { method: 'POST', headers: pledge.headers, body: slot(2, 12) })

    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ status: 'pending', rescheduled_from: old.id, slot: slot(2, 12) })
    const prev = await must(service.from('bookings').select('status').eq('id', old.id).single())
    expect(prev).toEqual({ status: 'cancelled' })
  })

  it('pledge reschedule outside availability is refused and leaves the original alone', async () => {
    const { brother, pledge } = await setup()
    const { body: old } = await book(pledge, brother.id)
    const res = await call(`/bookings/${old.id}/reschedule`, { method: 'POST', headers: pledge.headers, body: slot(3, 12) })
    expect(res.status).toBe(409)
    expect(await must(service.from('bookings').select('status').eq('id', old.id).single())).toEqual({ status: 'pending' })
  })

  it('brother reschedule is auto-confirmed, even outside their availability', async () => {
    const { brother, pledge } = await setup()
    const { body: old } = await book(pledge, brother.id)
    const res = await call(`/bookings/${old.id}/reschedule`, {
      method: 'POST',
      headers: brother.headers,
      body: { ...slot(3, 18), location: 'Cafe' },
    })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ status: 'confirmed', location: 'Cafe' })
  })

  it('completing an interview blocks booking that brother again', async () => {
    const { brother, pledge } = await setup()
    const past = await insertBooking(pledge.id, brother.id, slot(-1, 10), 'confirmed')

    const res = await call(`/bookings/${past.id}/complete`, { method: 'POST', headers: brother.headers })
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('completed')

    const again = await book(pledge, brother.id)
    expect(again.status).toBe(409)
    expect(again.body.error.message).toBe('You have already interviewed this brother')
  })

  it("can't complete an interview that hasn't started", async () => {
    const { brother, pledge } = await setup()
    const { body } = await book(pledge, brother.id)
    await call(`/bookings/${body.id}/confirm`, { method: 'POST', headers: brother.headers })
    expect((await call(`/bookings/${body.id}/complete`, { method: 'POST', headers: brother.headers })).status).toBe(409)
  })
})

describe('booking validation and permissions', () => {
  it.each([
    ['in the past', slot(-1, 11), 'Interview must start in the future'],
    ['longer than 4 hours', slot(2, 10, 5), 'Interviews can be at most 4 hours'],
    ['ending before it starts', { start: slot(2, 12).start, end: slot(2, 11).start }, 'start must be before end'],
  ])('400s a slot %s', async (_label, s, message) => {
    const { brother, pledge } = await setup()
    const res = await book(pledge, brother.id, s)
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe(message)
  })

  it.each([
    [{ location: '   ' }],
    [{ location: 'x'.repeat(201) }],
    [{ brother_id: 'nope' }],
    [{ start: 'tomorrow' }],
  ])('400s an invalid body %#', async (patch) => {
    const { brother, pledge } = await setup()
    const res = await call('/bookings', {
      method: 'POST',
      headers: pledge.headers,
      body: { brother_id: brother.id, ...slot(2, 11), location: 'Library', ...patch },
    })
    expect(res.status).toBe(400)
  })

  it('404s an unknown brother and 400s a pledge or inactive brother', async () => {
    const pledge = await createMember()
    const otherPledge = await createMember()
    const gone = await createMember({ role: 'brother', active: false })
    expect((await book(pledge, missingId())).status).toBe(404)
    expect((await book(pledge, otherPledge.id)).body.error.message).toBe('You can only book active brothers')
    expect((await book(pledge, gone.id)).body.error.message).toBe('You can only book active brothers')
  })

  it('403s all=true for non-admins and 400s an unknown status filter', async () => {
    const m = await createMember({ role: 'brother' })
    expect((await call('/bookings?all=true', { headers: m.headers })).status).toBe(403)
    expect((await call('/bookings?status=pending,bogus', { headers: m.headers })).status).toBe(400)
  })

  it('404s a booking that does not exist', async () => {
    const m = await createMember()
    expect((await call(`/bookings/${missingId()}`, { headers: m.headers })).status).toBe(404)
    expect((await call(`/bookings/${missingId()}/confirm`, { method: 'POST', headers: m.headers })).status).toBe(404)
  })

  it('only participants (or admins) can cancel; only participants can reschedule', async () => {
    const { brother, pledge } = await setup()
    const stranger = await createMember({ role: 'brother' })
    const admin = await createMember({ role: 'brother', admin: true })
    const { body } = await book(pledge, brother.id)

    expect((await call(`/bookings/${body.id}/cancel`, { method: 'POST', headers: stranger.headers })).status).toBe(403)
    expect(
      (await call(`/bookings/${body.id}/reschedule`, { method: 'POST', headers: admin.headers, body: slot(2, 12) })).status,
    ).toBe(403)
    expect((await call(`/bookings/${body.id}/cancel`, { method: 'POST', headers: admin.headers })).body.status).toBe(
      'cancelled',
    )
  })

  it('409s rescheduling a closed booking', async () => {
    const { brother, pledge } = await setup()
    const { body } = await book(pledge, brother.id)
    await call(`/bookings/${body.id}/decline`, { method: 'POST', headers: brother.headers })
    const res = await call(`/bookings/${body.id}/reschedule`, { method: 'POST', headers: pledge.headers, body: slot(2, 12) })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe('Cannot reschedule a declined booking')
  })

  it('only the brother or an admin can complete', async () => {
    const { brother, pledge } = await setup()
    const past = await insertBooking(pledge.id, brother.id, slot(-1, 10), 'confirmed')
    expect((await call(`/bookings/${past.id}/complete`, { method: 'POST', headers: pledge.headers })).status).toBe(403)
  })
})
