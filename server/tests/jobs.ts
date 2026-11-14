import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { createMember, insertBooking, must, service, slot } from './helpers/db.js'

const status = async (id: string) =>
  ((await must(service.from('bookings').select('status').eq('id', id).single())) as { status: string }).status

describe('POST /api/jobs/expire-pending against local Supabase', () => {
  it('expires pending bookings whose start has passed and leaves the rest', async () => {
    const pledge = await createMember()
    const b1 = await createMember({ role: 'brother' })
    const b2 = await createMember({ role: 'brother' })
    const b3 = await createMember({ role: 'brother' })
    const stale = await insertBooking(pledge.id, b1.id, slot(-1, 10))
    const upcoming = await insertBooking(pledge.id, b2.id, slot(2, 10))
    const confirmedPast = await insertBooking(pledge.id, b3.id, slot(-1, 12), 'confirmed')

    const res = await call('/jobs/expire-pending', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    })

    expect(res.status).toBe(200)
    expect(res.body.expired).toBeGreaterThanOrEqual(1)
    expect(await status(stale.id)).toBe('expired')
    expect(await status(upcoming.id)).toBe('pending')
    expect(await status(confirmedPast.id)).toBe('confirmed')
    const ev = await must(service.from('booking_events').select('status').eq('booking_id', stale.id))
    expect(ev).toEqual([{ status: 'expired' }])
  })

  it('401s without the cron secret', async () => {
    expect((await call('/jobs/expire-pending', { method: 'POST' })).status).toBe(401)
  })
})

describe('cron secret', () => {
  it.each([
    ['a wrong secret', { Authorization: 'Bearer nope' }],
    ['a non-Bearer header', { Authorization: 'test-cron-secret' }],
    ['a member token', null],
  ])('401s %s', async (_label, headers) => {
    const h = headers ?? (await createMember({ role: 'brother', admin: true })).headers
    expect((await call('/jobs/expire-pending', { method: 'POST', headers: h })).status).toBe(401)
  })
})
