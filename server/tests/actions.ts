import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hoursFromNow, ids, makeBooking, pgRange } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)
vi.mock('../src/lib/notify.js', () => ({ notifyBooking: vi.fn(), revokeActionTokens: vi.fn() }))

const { hashToken } = await import('../src/lib/tokens.js')
const { notifyBooking } = await import('../src/lib/notify.js')

const token = 'a'.repeat(43)
const tokenRow = (overrides: Record<string, unknown> = {}) => ({
  booking_id: ids.booking,
  action: 'confirm',
  expires_at: hoursFromNow(24),
  used_at: null,
  ...overrides,
})

beforeEach(() => {
  resetSupabase()
  vi.mocked(notifyBooking).mockReset()
})

describe('GET /api/actions/:token', () => {
  it('previews the action without auth and without mutating anything', async () => {
    const booking = makeBooking({ slot: pgRange('2026-12-01 15:00:00+00', '2026-12-01 16:00:00+00') })
    admin.on('action_tokens', { data: tokenRow() })
    admin.on('bookings', { data: booking })
    admin.on('profiles', { data: { full_name: 'Pat Pledge' } })

    const res = await call(`/actions/${token}`)

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      action: 'confirm',
      expires_at: expect.any(String),
      booking: {
        id: ids.booking,
        status: 'pending',
        slot: { start: '2026-12-01T15:00:00.000Z', end: '2026-12-01T16:00:00.000Z' },
        location: 'Library',
        pledge_name: 'Pat Pledge',
      },
    })
    expect(admin.opArgs('action_tokens', 'eq')).toEqual([['token_hash', hashToken(token)]])
    expect(admin.op('action_tokens', 'update')).toHaveLength(0)
    expect(admin.op('bookings', 'update')).toHaveLength(0)
  })

  it('returns pledge_name null when the pledge profile is gone', async () => {
    admin.on('action_tokens', { data: tokenRow() })
    admin.on('bookings', { data: makeBooking() })
    const res = await call(`/actions/${token}`)
    expect(res.body.booking.pledge_name).toBeNull()
  })

  it.each([
    ['unknown', null],
    ['used', tokenRow({ used_at: hoursFromNow(-1) })],
    ['expired', tokenRow({ expires_at: hoursFromNow(-1) })],
  ])('410s for an %s token', async (_label, row) => {
    admin.on('action_tokens', { data: row })
    const res = await call(`/actions/${token}`)
    expect(res.status).toBe(410)
    expect(res.body.error.code).toBe('token_invalid')
  })

  it.each([['short'], ['x'.repeat(201)]])('400s for a malformed token', async (t) => {
    const res = await call(`/actions/${t}`)
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('validation_error')
  })
})

describe('POST /api/actions/:token', () => {
  it('claims the token atomically then confirms the booking as its brother', async () => {
    admin.on('action_tokens', { data: tokenRow() }, { data: { booking_id: ids.booking } })
    admin.on(
      'bookings',
      { data: makeBooking() }, // route getBooking
      { data: makeBooking() }, // respondToBooking getBooking
      { data: makeBooking({ status: 'confirmed' }) }, // transition update
    )

    const res = await call(`/actions/${token}`, { method: 'POST' })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ booking_id: ids.booking, status: 'confirmed' })
    const claim = admin.queriesFor('action_tokens')[1]
    expect(claim.ops).toContainEqual(['update', [{ used_at: expect.any(String) }]])
    expect(claim.ops).toContainEqual(['is', ['used_at', null]])
    expect(admin.op('bookings', 'update')[0]).toMatchObject({ status: 'confirmed' })
    expect(notifyBooking).toHaveBeenCalledWith('booking_confirmed', expect.anything(), ids.brother)
  })

  it('declines when the token is a decline token', async () => {
    admin.on('action_tokens', { data: tokenRow({ action: 'decline' }) }, { data: { booking_id: ids.booking } })
    admin.on('bookings', { data: makeBooking() }, { data: makeBooking() }, { data: makeBooking({ status: 'declined' }) })
    const res = await call(`/actions/${token}`, { method: 'POST' })
    expect(res.body.status).toBe('declined')
  })

  it('410s when another request claimed the token first', async () => {
    admin.on('action_tokens', { data: tokenRow() }, { data: null })
    const res = await call(`/actions/${token}`, { method: 'POST' })
    expect(res.status).toBe(410)
    expect(admin.queriesFor('bookings')).toHaveLength(0)
  })

  it('410s for an expired token without claiming it', async () => {
    admin.on('action_tokens', { data: tokenRow({ expires_at: hoursFromNow(-1) }) })
    const res = await call(`/actions/${token}`, { method: 'POST' })
    expect(res.status).toBe(410)
    expect(admin.op('action_tokens', 'update')).toHaveLength(0)
  })

  it('409s when the booking is no longer pending', async () => {
    admin.on('action_tokens', { data: tokenRow() }, { data: { booking_id: ids.booking } })
    admin.on('bookings', { data: makeBooking({ status: 'cancelled' }) }, { data: makeBooking({ status: 'cancelled' }) }, { data: null })
    const res = await call(`/actions/${token}`, { method: 'POST' })
    expect(res.status).toBe(409)
  })

  it('409s when confirming an interview whose time has passed', async () => {
    const past = makeBooking({ slot: pgRange(hoursFromNow(-2), hoursFromNow(-1)) })
    admin.on('action_tokens', { data: tokenRow() }, { data: { booking_id: ids.booking } })
    admin.on('bookings', { data: past }, { data: past })
    const res = await call(`/actions/${token}`, { method: 'POST' })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe('This interview time has already passed')
  })
})
