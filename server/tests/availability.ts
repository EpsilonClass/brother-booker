import { beforeEach, describe, expect, it, vi } from 'vitest'
import { brotherProfile, hoursFromNow, ids, loginAs, pgRange, pledgeProfile } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, userDb } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

beforeEach(resetSupabase)

const period = pgRange('2026-12-01 15:00:00+00', '2026-12-01 18:00:00+00')
const parsed = { start: '2026-12-01T15:00:00.000Z', end: '2026-12-01T18:00:00.000Z' }

const window = (q: { ops: [string, unknown[]][] }, col: string) =>
  q.ops.find(([m, a]) => m === 'overlaps' && a[0] === col)?.[1][1] as string

describe('GET /api/availability/me', () => {
  it("returns the caller's blocks with parsed periods, defaulting to the next 60 days", async () => {
    const headers = loginAs(brotherProfile())
    userDb.on('availability_blocks', { data: [{ id: ids.block, user_id: ids.brother, period }] })

    const res = await call('/availability/me', { headers })

    expect(res.status).toBe(200)
    expect(res.body).toEqual([{ id: ids.block, user_id: ids.brother, period: parsed }])
    const [q] = userDb.queriesFor('availability_blocks')
    expect(q.ops).toContainEqual(['eq', ['user_id', ids.brother]])
    const [, start, end] = /^\[(.+),(.+)\)$/.exec(window(q, 'period'))!
    const days = (new Date(end).getTime() - new Date(start).getTime()) / 86400_000
    expect(days).toBeCloseTo(60, 2)
    expect(Math.abs(new Date(start).getTime() - Date.now())).toBeLessThan(5000)
  })

  it('uses an explicit from/to window', async () => {
    const headers = loginAs(brotherProfile())
    userDb.on('availability_blocks', { data: [] })
    await call('/availability/me?from=2026-12-01T00:00:00Z&to=2026-12-08T00:00:00Z', { headers })
    expect(window(userDb.queriesFor('availability_blocks')[0], 'period')).toBe(
      '[2026-12-01T00:00:00.000Z,2026-12-08T00:00:00.000Z)',
    )
  })

  it('400s when from is not before to', async () => {
    const res = await call('/availability/me?from=2026-12-08T00:00:00Z&to=2026-12-01T00:00:00Z', {
      headers: loginAs(brotherProfile()),
    })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('from must be before to')
  })

  it('400s for a malformed date', async () => {
    const res = await call('/availability/me?from=monday', { headers: loginAs(brotherProfile()) })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/availability/users/:id', () => {
  it("returns the member's blocks plus busy slots from active bookings", async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('profiles', { data: { id: ids.brother, active: true } })
    admin.on('availability_blocks', { data: [{ id: ids.block, period }] })
    admin.on('bookings', { data: [{ slot: pgRange('2026-12-01 16:00:00+00', '2026-12-01 17:00:00+00') }] })

    const res = await call(`/availability/users/${ids.brother}`, { headers })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      blocks: [{ id: ids.block, period: parsed }],
      busy: [{ start: '2026-12-01T16:00:00.000Z', end: '2026-12-01T17:00:00.000Z' }],
    })
    const [bq] = admin.queriesFor('bookings')
    expect(bq.ops).toContainEqual(['or', [`brother_id.eq.${ids.brother},pledge_id.eq.${ids.brother}`]])
    expect(bq.ops).toContainEqual(['in', ['status', ['pending', 'confirmed']]])
  })

  it.each([
    ['missing', null],
    ['inactive', { id: ids.brother, active: false }],
  ])('404s for a %s member', async (_label, member) => {
    const headers = loginAs(pledgeProfile())
    admin.on('profiles', { data: member })
    const res = await call(`/availability/users/${ids.brother}`, { headers })
    expect(res.status).toBe(404)
    expect(admin.queriesFor('availability_blocks')).toHaveLength(0)
  })

  it('400s for a non-UUID id', async () => {
    const res = await call('/availability/users/123', { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(400)
  })
})

describe('POST /api/availability', () => {
  it('creates a block for the caller via the user client', async () => {
    const headers = loginAs(brotherProfile())
    const start = hoursFromNow(24)
    const end = hoursFromNow(27)
    userDb.on('availability_blocks', { data: { id: ids.block, user_id: ids.brother, period: pgRange(start, end) } })

    const res = await call('/availability', { method: 'POST', headers, body: { start, end } })

    expect(res.status).toBe(201)
    expect(res.body.period).toEqual({ start, end })
    expect(userDb.op('availability_blocks', 'insert')).toEqual([
      { user_id: ids.brother, period: `[${start},${end})` },
    ])
  })

  it('400s for a block entirely in the past', async () => {
    const res = await call('/availability', {
      method: 'POST',
      headers: loginAs(brotherProfile()),
      body: { start: hoursFromNow(-3), end: hoursFromNow(-1) },
    })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('Availability must be in the future')
  })

  it('allows a block that is currently in progress', async () => {
    const headers = loginAs(brotherProfile())
    userDb.on('availability_blocks', { data: { id: ids.block, period } })
    const res = await call('/availability', {
      method: 'POST',
      headers,
      body: { start: hoursFromNow(-1), end: hoursFromNow(1) },
    })
    expect(res.status).toBe(201)
  })

  it('400s when start is not before end', async () => {
    const t = hoursFromNow(5)
    const res = await call('/availability', { method: 'POST', headers: loginAs(brotherProfile()), body: { start: t, end: t } })
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('validation_error')
  })

  it('409s when it overlaps an existing block (exclusion constraint)', async () => {
    const headers = loginAs(brotherProfile())
    userDb.on('availability_blocks', { error: { code: '23P01', message: 'conflicting key value' } })
    const res = await call('/availability', {
      method: 'POST',
      headers,
      body: { start: hoursFromNow(24), end: hoursFromNow(25) },
    })
    expect(res.status).toBe(409)
  })
})

describe('DELETE /api/availability/:id', () => {
  it('deletes via the user client and returns 204', async () => {
    const headers = loginAs(brotherProfile())
    userDb.on('availability_blocks', { data: { id: ids.block } })
    const res = await call(`/availability/${ids.block}`, { method: 'DELETE', headers })
    expect(res.status).toBe(204)
    expect(userDb.opArgs('availability_blocks', 'eq')).toEqual([['id', ids.block]])
    expect(admin.queriesFor('availability_blocks')).toHaveLength(0)
  })

  it("404s when the block doesn't exist or belongs to someone else", async () => {
    const res = await call(`/availability/${ids.block}`, { method: 'DELETE', headers: loginAs(brotherProfile()) })
    expect(res.status).toBe(404)
    expect(res.body.error.message).toBe('Availability block not found')
  })
})
