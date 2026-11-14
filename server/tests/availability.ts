import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { createMember, insertBooking, slot } from './helpers/db.js'

const window = (from: number, to: number) => `from=${slot(from, 0).start}&to=${slot(to, 0).start}`

describe('availability against local Supabase', () => {
  it('creates a block and lists it back with a parsed period', async () => {
    const bro = await createMember({ role: 'brother' })
    const s = slot(3, 14, 3)

    const created = await call('/availability', { method: 'POST', headers: bro.headers, body: s })
    expect(created.status).toBe(201)
    expect(created.body.period).toEqual(s)

    const list = await call(`/availability/me?${window(2, 5)}`, { headers: bro.headers })
    expect(list.status).toBe(200)
    expect(list.body).toEqual([expect.objectContaining({ id: created.body.id, user_id: bro.id, period: s })])
  })

  it('409s on an overlapping block (exclusion constraint)', async () => {
    const bro = await createMember({ role: 'brother' })
    await call('/availability', { method: 'POST', headers: bro.headers, body: slot(3, 14, 3) })
    const res = await call('/availability', { method: 'POST', headers: bro.headers, body: slot(3, 16, 2) })
    expect(res.status).toBe(409)
  })

  it('allows back-to-back blocks (ranges are half-open)', async () => {
    const bro = await createMember({ role: 'brother' })
    await call('/availability', { method: 'POST', headers: bro.headers, body: slot(3, 14, 2) })
    const res = await call('/availability', { method: 'POST', headers: bro.headers, body: slot(3, 16, 2) })
    expect(res.status).toBe(201)
  })

  it('lets two members have overlapping blocks', async () => {
    const a = await createMember({ role: 'brother' })
    const b = await createMember({ role: 'brother' })
    expect((await call('/availability', { method: 'POST', headers: a.headers, body: slot(3, 14) })).status).toBe(201)
    expect((await call('/availability', { method: 'POST', headers: b.headers, body: slot(3, 14) })).status).toBe(201)
  })

  it("shows another member's blocks and busy slots", async () => {
    const bro = await createMember({ role: 'brother' })
    const pledge = await createMember()
    const other = await createMember()
    const block = slot(4, 10, 4)
    const taken = slot(4, 11)
    await call('/availability', { method: 'POST', headers: bro.headers, body: block })
    await insertBooking(other.id, bro.id, taken, 'confirmed')
    await insertBooking(other.id, bro.id, slot(4, 13), 'cancelled') // not busy

    const res = await call(`/availability/users/${bro.id}?${window(3, 6)}`, { headers: pledge.headers })

    expect(res.status).toBe(200)
    expect(res.body.blocks.map((b: { period: unknown }) => b.period)).toEqual([block])
    expect(res.body.busy).toEqual([taken])
  })

  it('404s for a deactivated member', async () => {
    const pledge = await createMember()
    const gone = await createMember({ role: 'brother', active: false })
    expect((await call(`/availability/users/${gone.id}`, { headers: pledge.headers })).status).toBe(404)
  })

  it("only the owner can delete a block (RLS makes others' look missing)", async () => {
    const bro = await createMember({ role: 'brother' })
    const other = await createMember({ role: 'brother' })
    const { body } = await call('/availability', { method: 'POST', headers: bro.headers, body: slot(5, 9) })

    expect((await call(`/availability/${body.id}`, { method: 'DELETE', headers: other.headers })).status).toBe(404)
    expect((await call(`/availability/${body.id}`, { method: 'DELETE', headers: bro.headers })).status).toBe(204)
    expect((await call(`/availability/me?${window(4, 6)}`, { headers: bro.headers })).body).toEqual([])
  })
})

describe('availability validation', () => {
  it('400s a block entirely in the past', async () => {
    const bro = await createMember({ role: 'brother' })
    const res = await call('/availability', { method: 'POST', headers: bro.headers, body: slot(-2, 10) })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('Availability must be in the future')
  })

  it('400s start >= end and a reversed query window', async () => {
    const bro = await createMember({ role: 'brother' })
    const s = slot(3, 10)
    expect((await call('/availability', { method: 'POST', headers: bro.headers, body: { start: s.end, end: s.start } })).status).toBe(400)
    expect((await call(`/availability/me?from=${slot(5, 0).start}&to=${slot(3, 0).start}`, { headers: bro.headers })).status).toBe(400)
  })
})
