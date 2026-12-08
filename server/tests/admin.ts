import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { createMember, insertBooking, must, service, slot } from './helpers/db.js'

describe('GET /api/admin/email-log', () => {
  it('403s for non-admins', async () => {
    const m = await createMember({ role: 'brother' })
    expect((await call('/admin/email-log', { headers: m.headers })).status).toBe(403)
  })

  it('returns rows newest first, filtered by booking and recipient', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const pledge = await createMember()
    const brother = await createMember({ role: 'brother' })
    const booking = await insertBooking(pledge.id, brother.id, slot(2, 10))
    // Rows use the kinds the DB allows (see the email_log mismatch in bookings.ts).
    await must(
      service.from('email_log').insert([
        { booking_id: booking.id, recipient_id: brother.id, kind: 'request', sent_at: '2026-01-01T00:00:00Z' },
        { booking_id: booking.id, recipient_id: pledge.id, kind: 'confirmation', sent_at: '2026-01-02T00:00:00Z' },
      ]),
    )

    const all = await call(`/admin/email-log?booking_id=${booking.id}`, { headers: admin.headers })
    expect(all.status).toBe(200)
    expect(all.body.map((r: { kind: string }) => r.kind)).toEqual(['confirmation', 'request'])

    const one = await call(`/admin/email-log?booking_id=${booking.id}&recipient_id=${brother.id}`, {
      headers: admin.headers,
    })
    expect(one.body.map((r: { kind: string }) => r.kind)).toEqual(['request'])

    const paged = await call(
      `/admin/email-log?booking_id=${booking.id}&limit=1&before=2026-01-02T00:00:00Z`,
      { headers: admin.headers },
    )
    expect(paged.body.map((r: { kind: string }) => r.kind)).toEqual(['request'])
  })

  it.each(['limit=0', 'limit=500', 'booking_id=nope', 'before=yesterday'])('400s on %s', async (qs) => {
    const admin = await createMember({ role: 'brother', admin: true })
    expect((await call(`/admin/email-log?${qs}`, { headers: admin.headers })).status).toBe(400)
  })
})
