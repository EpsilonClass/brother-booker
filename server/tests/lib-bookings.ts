import { describe, expect, it } from 'vitest'
import {
  ACTIVE_STATUSES,
  assertNoOverlap,
  assertWithinAvailability,
  getBooking,
  recordEvent,
  respondToBooking,
  transition,
} from '../src/lib/bookings.js'
import { addAvailability, createMember, insertActionToken, insertBooking, missingId, must, service, slot } from './helpers/db.js'

async function pair() {
  const pledge = await createMember()
  const brother = await createMember({ role: 'brother' })
  return { pledge, brother }
}

const events = async (id: string) =>
  (await must(service.from('booking_events').select('status').eq('booking_id', id).order('id'))).map(
    (e: { status: string }) => e.status,
  )

describe('ACTIVE_STATUSES', () => {
  it('is pending + confirmed', () => {
    expect(ACTIVE_STATUSES).toEqual(['pending', 'confirmed'])
  })
})

describe('getBooking', () => {
  it('returns the row', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10))
    await expect(getBooking(b.id)).resolves.toMatchObject({ id: b.id, pledge_id: pledge.id, status: 'pending' })
  })

  it('404s a missing booking', async () => {
    await expect(getBooking(missingId())).rejects.toMatchObject({ status: 404, message: 'Booking not found' })
  })

  it('400s a malformed id (Postgres 22P02)', async () => {
    await expect(getBooking('not-a-uuid')).rejects.toMatchObject({ status: 400 })
  })
})

describe('recordEvent', () => {
  it('appends to booking_events', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10))
    await recordEvent(b.id, 'confirmed')
    expect(await events(b.id)).toEqual(['confirmed'])
  })

  it('swallows errors (e.g. unknown booking)', async () => {
    await expect(recordEvent(missingId(), 'confirmed')).resolves.toBeUndefined()
  })
})

describe('transition', () => {
  it('moves status, applies extra fields, records the event, and revokes action tokens', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10))
    await insertActionToken(b.id, 'decline')
    const respondedAt = new Date().toISOString()

    const updated = await transition(b.id, ['pending'], 'declined', { actorId: brother.id, extra: { responded_at: respondedAt } })

    expect(updated).toMatchObject({ id: b.id, status: 'declined' })
    expect(new Date((updated as unknown as { responded_at: string }).responded_at).toISOString()).toBe(respondedAt)
    expect(await events(b.id)).toEqual(['declined'])
    const tokens = await must(service.from('action_tokens').select('used_at').eq('booking_id', b.id))
    expect(tokens).toEqual([{ used_at: expect.any(String) }])
  })

  it('409s when the current status is not allowed, and changes nothing', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10), 'cancelled')
    await expect(transition(b.id, ['pending'], 'confirmed', { actorId: brother.id })).rejects.toMatchObject({
      status: 409,
      message: 'Booking can only be confirmed from status: pending',
    })
    expect((await getBooking(b.id)).status).toBe('cancelled')
    expect(await events(b.id)).toEqual([])
  })

  it('only one of two concurrent transitions wins', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10))
    const results = await Promise.allSettled([
      transition(b.id, ['pending'], 'confirmed', { actorId: brother.id }),
      transition(b.id, ['pending'], 'cancelled', { actorId: pledge.id }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
  })
})

describe('respondToBooking', () => {
  it('confirms for the requested brother and sets responded_at', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10))
    const res = await respondToBooking(b.id, brother.id, 'confirm')
    expect(res.status).toBe('confirmed')
    expect((res as unknown as { responded_at: string | null }).responded_at).not.toBeNull()
  })

  it('declines', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10))
    expect((await respondToBooking(b.id, brother.id, 'decline')).status).toBe('declined')
  })

  it('403s anyone else', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10))
    await expect(respondToBooking(b.id, pledge.id, 'confirm')).rejects.toMatchObject({ status: 403 })
  })

  it('refuses to confirm a time that has started', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(-1, 10))
    await expect(respondToBooking(b.id, brother.id, 'confirm')).rejects.toMatchObject({
      status: 409,
      message: 'This interview time has already passed',
    })
  })
})

describe('assertNoOverlap (real tstzrange && on the bookings table)', () => {
  it('409s when either participant has an active booking that overlaps', async () => {
    const { pledge, brother } = await pair()
    const other = await createMember()
    await insertBooking(other.id, brother.id, slot(2, 10, 2))
    await expect(assertNoOverlap(slot(2, 11), [pledge.id, brother.id])).rejects.toMatchObject({ status: 409 })
  })

  it('allows back-to-back slots (half-open ranges)', async () => {
    const { pledge, brother } = await pair()
    await insertBooking(pledge.id, brother.id, slot(2, 10))
    await expect(assertNoOverlap(slot(2, 11), [pledge.id, brother.id])).resolves.toBeUndefined()
  })

  it('ignores cancelled/declined bookings', async () => {
    const { pledge, brother } = await pair()
    await insertBooking(pledge.id, brother.id, slot(2, 10), 'cancelled')
    await expect(assertNoOverlap(slot(2, 10), [pledge.id, brother.id])).resolves.toBeUndefined()
  })

  it('can ignore the booking being rescheduled', async () => {
    const { pledge, brother } = await pair()
    const b = await insertBooking(pledge.id, brother.id, slot(2, 10, 2))
    await expect(assertNoOverlap(slot(2, 11), [pledge.id, brother.id], b.id)).resolves.toBeUndefined()
  })
})

describe('assertWithinAvailability (real tstzrange @> on availability_blocks)', () => {
  it('passes for a slot inside a block, including touching both edges', async () => {
    const { brother } = await pair()
    await addAvailability(brother.id, slot(2, 10, 3))
    await expect(assertWithinAvailability(brother.id, slot(2, 11))).resolves.toBeUndefined()
    await expect(assertWithinAvailability(brother.id, slot(2, 10, 3))).resolves.toBeUndefined()
  })

  it('409s a slot that spills past the block', async () => {
    const { brother } = await pair()
    await addAvailability(brother.id, slot(2, 10, 3))
    await expect(assertWithinAvailability(brother.id, slot(2, 12, 2))).rejects.toMatchObject({ status: 409 })
  })

  it('409s a slot spanning two back-to-back blocks (must fit one block)', async () => {
    const { brother } = await pair()
    await addAvailability(brother.id, slot(2, 10, 1))
    await addAvailability(brother.id, slot(2, 11, 1))
    await expect(assertWithinAvailability(brother.id, slot(2, 10, 2))).rejects.toMatchObject({ status: 409 })
  })
})
