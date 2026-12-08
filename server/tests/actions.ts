import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { addAvailability, createMember, insertActionToken, insertBooking, must, printedMail, service, slot } from './helpers/db.js'

/** A pending future booking between a fresh pledge and brother. */
async function pendingBooking() {
  const pledge = await createMember()
  const brother = await createMember({ role: 'brother' })
  const booking = await insertBooking(pledge.id, brother.id, slot(2, 11))
  return { pledge, brother, booking }
}

const status = async (id: string) =>
  ((await must(service.from('bookings').select('status').eq('id', id).single())) as { status: string }).status

describe('emailed confirm link, end to end', () => {
  // Fails until notify.ts and action_tokens agree on the action name ('confirm' vs 'accept'):
  // today the token insert is rejected, so no email and no link are produced.
  it('request email carries a confirm link that previews, then confirms once', async () => {
    const pledge = await createMember()
    const brother = await createMember({ role: 'brother' })
    await addAvailability(brother.id, slot(2, 10, 4))
    const { body } = await call('/bookings', {
      method: 'POST',
      headers: pledge.headers,
      body: { brother_id: brother.id, ...slot(2, 11), location: 'Library' },
    })

    const token = /Confirm: http:\/\/app\.test\/actions\/(\S+)/.exec((await printedMail()).join('\n'))?.[1]
    expect(token, 'request email with a confirm link').toBeDefined()

    const preview = await call(`/actions/${token}`)
    expect(preview.status).toBe(200)
    expect(preview.body).toMatchObject({ action: 'confirm', booking: { id: body.id, status: 'pending' } })

    expect((await call(`/actions/${token}`, { method: 'POST' })).body).toEqual({ booking_id: body.id, status: 'confirmed' })
    expect((await call(`/actions/${token}`, { method: 'POST' })).status).toBe(410)
  })
})

describe('GET /api/actions/:token', () => {
  it('previews without auth and without changing anything', async () => {
    const { pledge, booking } = await pendingBooking()
    const token = await insertActionToken(booking.id, 'decline')

    const res = await call(`/actions/${token}`)

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      action: 'decline',
      booking: { id: booking.id, status: 'pending', slot: slot(2, 11), location: 'Library', pledge_name: pledge.full_name },
    })
    expect(await status(booking.id)).toBe('pending')
    const row = await must(service.from('action_tokens').select('used_at').eq('booking_id', booking.id).single())
    expect(row).toEqual({ used_at: null })
  })

  it('410s unknown, used and expired tokens', async () => {
    const { booking } = await pendingBooking()
    const used = await insertActionToken(booking.id, 'decline', { used: true })
    const expired = await insertActionToken(booking.id, 'decline', { expiresInHours: -1 })
    for (const t of ['x'.repeat(43), used, expired]) {
      const res = await call(`/actions/${t}`)
      expect(res.status).toBe(410)
      expect(res.body.error.code).toBe('token_invalid')
    }
  })

  it('400s a malformed token', async () => {
    expect((await call('/actions/short')).status).toBe(400)
  })
})

describe('POST /api/actions/:token', () => {
  it('declines the booking, burns the token, and revokes the others', async () => {
    const { booking } = await pendingBooking()
    const decline = await insertActionToken(booking.id, 'decline')
    const other = await insertActionToken(booking.id, 'decline')

    const res = await call(`/actions/${decline}`, { method: 'POST' })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ booking_id: booking.id, status: 'declined' })
    expect(await status(booking.id)).toBe('declined')
    expect((await call(`/actions/${decline}`, { method: 'POST' })).status).toBe(410)
    expect((await call(`/actions/${other}`)).status).toBe(410)
  })

  it('cancelling in the app kills outstanding links', async () => {
    const { pledge, booking } = await pendingBooking()
    const token = await insertActionToken(booking.id, 'decline')
    await call(`/bookings/${booking.id}/cancel`, { method: 'POST', headers: pledge.headers })
    expect((await call(`/actions/${token}`, { method: 'POST' })).status).toBe(410)
  })

  it('409s when the booking is no longer pending but the token is still live', async () => {
    const { booking } = await pendingBooking()
    const token = await insertActionToken(booking.id, 'decline')
    await must(service.from('bookings').update({ status: 'cancelled' }).eq('id', booking.id))
    expect((await call(`/actions/${token}`, { method: 'POST' })).status).toBe(409)
  })

  it('410s an expired token without touching the booking', async () => {
    const { booking } = await pendingBooking()
    const token = await insertActionToken(booking.id, 'decline', { expiresInHours: -1 })
    expect((await call(`/actions/${token}`, { method: 'POST' })).status).toBe(410)
    expect(await status(booking.id)).toBe('pending')
  })
})
