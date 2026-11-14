import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hoursFromNow, ids, makeBooking, pgRange } from './helpers/fixtures.js'
import { admin, resetSupabase } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)
vi.mock('../src/lib/notify.js', () => ({ notifyBooking: vi.fn(), revokeActionTokens: vi.fn() }))

const { ACTIVE_STATUSES, assertNoOverlap, assertWithinAvailability, getBooking, recordEvent, respondToBooking, transition } =
  await import('../src/lib/bookings.js')
const { notifyBooking, revokeActionTokens } = await import('../src/lib/notify.js')

const slot = { start: '2026-12-01T15:00:00Z', end: '2026-12-01T16:00:00Z' }

beforeEach(() => {
  resetSupabase()
  vi.mocked(notifyBooking).mockReset()
  vi.mocked(revokeActionTokens).mockReset()
})

describe('ACTIVE_STATUSES', () => {
  it('is pending + confirmed', () => {
    expect(ACTIVE_STATUSES).toEqual(['pending', 'confirmed'])
  })
})

describe('getBooking', () => {
  it('returns the row', async () => {
    const b = makeBooking()
    admin.on('bookings', { data: b })
    await expect(getBooking(ids.booking)).resolves.toEqual(b)
    expect(admin.op('bookings', 'eq')).toEqual(['id'])
  })

  it('throws 404 when missing', async () => {
    await expect(getBooking(ids.booking)).rejects.toMatchObject({ status: 404, message: 'Booking not found' })
  })

  it('maps database errors', async () => {
    admin.on('bookings', { error: { code: '22P02', message: 'bad uuid' } })
    await expect(getBooking('x')).rejects.toMatchObject({ status: 400 })
  })
})

describe('recordEvent', () => {
  it('inserts into booking_events', async () => {
    await recordEvent(ids.booking, 'confirmed')
    expect(admin.op('booking_events', 'insert')).toEqual([{ booking_id: ids.booking, status: 'confirmed' }])
  })

  it('swallows insert errors', async () => {
    admin.on('booking_events', { error: { message: 'nope' } })
    await expect(recordEvent(ids.booking, 'confirmed')).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalled()
  })
})

describe('transition', () => {
  it('updates guarded on the from-statuses, records an event, revokes tokens, and emails', async () => {
    const updated = makeBooking({ status: 'cancelled' })
    admin.on('bookings', { data: updated })

    const result = await transition(ids.booking, ['pending', 'confirmed'], 'cancelled', {
      actorId: ids.pledge,
      email: 'booking_cancelled',
      extra: { foo: 'bar' },
    })

    expect(result).toEqual(updated)
    const [q] = admin.queriesFor('bookings')
    expect(q.ops).toContainEqual(['update', [{ status: 'cancelled', updated_at: expect.any(String), foo: 'bar' }]])
    expect(q.ops).toContainEqual(['eq', ['id', ids.booking]])
    expect(q.ops).toContainEqual(['in', ['status', ['pending', 'confirmed']]])
    expect(admin.op('booking_events', 'insert')).toEqual([{ booking_id: ids.booking, status: 'cancelled' }])
    expect(revokeActionTokens).toHaveBeenCalledWith(ids.booking)
    expect(notifyBooking).toHaveBeenCalledWith('booking_cancelled', updated, ids.pledge)
  })

  it('does not email when no email kind is given', async () => {
    admin.on('bookings', { data: makeBooking({ status: 'completed' }) })
    await transition(ids.booking, ['confirmed'], 'completed', { actorId: ids.brother })
    expect(notifyBooking).not.toHaveBeenCalled()
  })

  it('does not revoke tokens when moving to pending', async () => {
    admin.on('bookings', { data: makeBooking({ status: 'pending' }) })
    await transition(ids.booking, ['cancelled'], 'pending', { actorId: ids.admin })
    expect(revokeActionTokens).not.toHaveBeenCalled()
  })

  it('throws 409 when the guard matches no row (status changed concurrently)', async () => {
    admin.on('bookings', { data: null })
    await expect(transition(ids.booking, ['pending'], 'confirmed', { actorId: ids.brother })).rejects.toMatchObject({
      status: 409,
      message: 'Booking can only be confirmed from status: pending',
    })
    expect(admin.queriesFor('booking_events')).toHaveLength(0)
    expect(revokeActionTokens).not.toHaveBeenCalled()
  })
})

describe('respondToBooking', () => {
  it('confirms a pending future booking for the requested brother', async () => {
    admin.on('bookings', { data: makeBooking() }, { data: makeBooking({ status: 'confirmed' }) })
    const b = await respondToBooking(ids.booking, ids.brother, 'confirm')
    expect(b.status).toBe('confirmed')
    const update = admin.op('bookings', 'update')[0] as Record<string, unknown>
    expect(update).toMatchObject({ status: 'confirmed', responded_at: expect.any(String) })
    expect(notifyBooking).toHaveBeenCalledWith('booking_confirmed', expect.anything(), ids.brother)
  })

  it('declines with the declined email', async () => {
    admin.on('bookings', { data: makeBooking() }, { data: makeBooking({ status: 'declined' }) })
    await respondToBooking(ids.booking, ids.brother, 'decline')
    expect(admin.op('bookings', 'update')[0]).toMatchObject({ status: 'declined' })
    expect(notifyBooking).toHaveBeenCalledWith('booking_declined', expect.anything(), ids.brother)
  })

  it('rejects anyone other than the requested brother', async () => {
    admin.on('bookings', { data: makeBooking() })
    await expect(respondToBooking(ids.booking, ids.other, 'confirm')).rejects.toMatchObject({ status: 403 })
    expect(admin.op('bookings', 'update')).toHaveLength(0)
  })

  it('refuses to confirm a slot that already started', async () => {
    admin.on('bookings', { data: makeBooking({ slot: pgRange(hoursFromNow(-1), hoursFromNow(1)) }) })
    await expect(respondToBooking(ids.booking, ids.brother, 'confirm')).rejects.toMatchObject({
      status: 409,
      message: 'This interview time has already passed',
    })
  })

  it('still allows declining a slot that already started', async () => {
    admin.on(
      'bookings',
      { data: makeBooking({ slot: pgRange(hoursFromNow(-1), hoursFromNow(1)) }) },
      { data: makeBooking({ status: 'declined' }) },
    )
    await expect(respondToBooking(ids.booking, ids.brother, 'decline')).resolves.toMatchObject({ status: 'declined' })
  })
})

describe('assertNoOverlap', () => {
  it('passes when nothing overlaps and queries active bookings for both participants', async () => {
    admin.on('bookings', { data: [] })
    await assertNoOverlap(slot, [ids.pledge, ids.brother])
    const [q] = admin.queriesFor('bookings')
    expect(q.ops).toContainEqual(['in', ['status', ['pending', 'confirmed']]])
    expect(q.ops).toContainEqual(['or', [`pledge_id.in.(${ids.pledge},${ids.brother}),brother_id.in.(${ids.pledge},${ids.brother})`]])
    expect(q.ops).toContainEqual(['overlaps', ['slot', '[2026-12-01T15:00:00.000Z,2026-12-01T16:00:00.000Z)']])
    expect(q.ops.some(([m]) => m === 'neq')).toBe(false)
  })

  it('throws 409 on overlap', async () => {
    admin.on('bookings', { data: [{ id: ids.booking2 }] })
    await expect(assertNoOverlap(slot, [ids.pledge])).rejects.toMatchObject({ status: 409 })
  })

  it('excludes the booking being rescheduled', async () => {
    admin.on('bookings', { data: [] })
    await assertNoOverlap(slot, [ids.pledge], ids.booking)
    expect(admin.opArgs('bookings', 'neq')).toEqual([['id', ids.booking]])
  })
})

describe('assertWithinAvailability', () => {
  it('passes when a block contains the slot', async () => {
    admin.on('availability_blocks', { data: [{ id: ids.block }] })
    await assertWithinAvailability(ids.brother, slot)
    const [q] = admin.queriesFor('availability_blocks')
    expect(q.ops).toContainEqual(['eq', ['user_id', ids.brother]])
    expect(q.ops).toContainEqual(['contains', ['period', '[2026-12-01T15:00:00.000Z,2026-12-01T16:00:00.000Z)']])
  })

  it('throws 409 when no block contains the slot', async () => {
    admin.on('availability_blocks', { data: [] })
    await expect(assertWithinAvailability(ids.brother, slot)).rejects.toMatchObject({ status: 409 })
  })
})
