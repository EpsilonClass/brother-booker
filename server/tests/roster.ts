import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adminProfile, brotherProfile, ids, loginAs } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, userDb } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

beforeEach(resetSupabase)

const entry = { email: 'new@example.com', full_name: 'New Person', class_id: 2, role: 'pledge', is_admin: false }

describe('roster admin gate', () => {
  it.each([
    ['GET', '/roster'],
    ['POST', '/roster'],
    ['PATCH', '/roster/a@example.com'],
    ['DELETE', '/roster/a@example.com'],
  ])('%s %s 403s for non-admins', async (method, path) => {
    const res = await call(path, { method, headers: loginAs(brotherProfile()), body: method === 'GET' ? undefined : {} })
    expect(res.status).toBe(403)
  })
})

describe('GET /api/roster', () => {
  it('lists via the user client ordered by name', async () => {
    const headers = loginAs(adminProfile())
    userDb.on('roster', { data: [entry] })
    const res = await call('/roster', { headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual([entry])
    expect(userDb.opArgs('roster', 'order')).toEqual([['full_name']])
  })

  it('filters by class_id, role, and a sanitized search', async () => {
    const headers = loginAs(adminProfile())
    userDb.on('roster', { data: [] })
    await call(`/roster?class_id=2&role=pledge&q=${encodeURIComponent('jo,(h)n%')}`, { headers })
    const [q] = userDb.queriesFor('roster')
    expect(q.ops).toContainEqual(['eq', ['class_id', 2]])
    expect(q.ops).toContainEqual(['eq', ['role', 'pledge']])
    expect(q.ops).toContainEqual(['or', ['full_name.ilike.%john%,email.ilike.%john%']])
  })

  it('400s for an invalid role', async () => {
    const res = await call('/roster?role=alumni', { headers: loginAs(adminProfile()) })
    expect(res.status).toBe(400)
  })
})

describe('POST /api/roster', () => {
  it('upserts entries on email (lowercased) and syncs existing profiles', async () => {
    const headers = loginAs(adminProfile())
    admin.on('roster', { data: [entry] })

    const res = await call('/roster', {
      method: 'POST',
      headers,
      body: { entries: [{ email: 'New@Example.com', full_name: ' New Person ', class_id: 2, role: 'pledge' }] },
    })

    expect(res.status).toBe(201)
    expect(res.body).toEqual([entry])
    expect(admin.opArgs('roster', 'upsert')).toEqual([[[{ ...entry, added_by: ids.admin }], { onConflict: 'email' }]])

    // the first `profiles` query is the auth lookup; the second is the sync
    const sync = admin.queriesFor('profiles')[1]
    expect(sync.ops).toContainEqual([
      'update',
      [{ full_name: 'New Person', class_id: 2, role: 'pledge', is_admin: false, updated_at: expect.any(String) }],
    ])
    expect(sync.ops).toContainEqual(['eq', ['email', 'new@example.com']])
  })

  it('syncs every entry', async () => {
    const headers = loginAs(adminProfile())
    admin.on('roster', { data: [] })
    await call('/roster', {
      method: 'POST',
      headers,
      body: { entries: [entry, { ...entry, email: 'two@example.com' }] },
    })
    expect(admin.queriesFor('profiles')).toHaveLength(3)
  })

  it.each([
    [{ entries: [] }],
    [{ entries: [{ ...entry, email: 'not-an-email' }] }],
    [{ entries: [{ ...entry, role: 'alumni' }] }],
    [{ entries: Array(501).fill(entry) }],
  ])('400s for invalid body %#', async (body) => {
    const res = await call('/roster', { method: 'POST', headers: loginAs(adminProfile()), body })
    expect(res.status).toBe(400)
  })
})

describe('PATCH /api/roster/:email', () => {
  // BUG: `update` is `entry.omit(...).partial()`, but zod 4 still applies `is_admin`'s `.default(false)`
  // after `.partial()`, so a PATCH that omits is_admin silently demotes the member. These two tests fail until fixed.
  it('updates only the provided fields (does not reset is_admin) and syncs the profile', async () => {
    const headers = loginAs(adminProfile())
    admin.on('roster', { data: { ...entry, role: 'brother' } })

    const res = await call('/roster/new@example.com', { method: 'PATCH', headers, body: { role: 'brother' } })

    expect(res.status).toBe(200)
    expect(admin.op('roster', 'update')).toEqual([{ role: 'brother' }])
    expect(admin.queriesFor('profiles')[1].ops).toContainEqual([
      'update',
      [{ role: 'brother', updated_at: expect.any(String) }],
    ])
  })

  it('does not touch profiles for an empty update (BUG: see above)', async () => {
    const headers = loginAs(adminProfile())
    admin.on('roster', { data: entry })
    await call('/roster/new@example.com', { method: 'PATCH', headers, body: {} })
    expect(admin.queriesFor('profiles')).toHaveLength(1) // auth only
  })

  it('404s for an unknown entry and skips syncing', async () => {
    const res = await call('/roster/ghost@example.com', {
      method: 'PATCH',
      headers: loginAs(adminProfile()),
      body: { role: 'brother' },
    })
    expect(res.status).toBe(404)
    expect(res.body.error.message).toBe('Roster entry not found')
    expect(admin.queriesFor('profiles')).toHaveLength(1)
  })

  it('400s for an invalid email param', async () => {
    const res = await call('/roster/not-an-email', { method: 'PATCH', headers: loginAs(adminProfile()), body: {} })
    expect(res.status).toBe(400)
  })
})

describe('DELETE /api/roster/:email', () => {
  it('removes the entry and deactivates the profile', async () => {
    const headers = loginAs(adminProfile())
    admin.on('roster', { data: { email: entry.email } })

    const res = await call(`/roster/${entry.email}`, { method: 'DELETE', headers })

    expect(res.status).toBe(204)
    expect(admin.opArgs('roster', 'eq')).toEqual([['email', entry.email]])
    expect(admin.queriesFor('profiles')[1].ops).toContainEqual([
      'update',
      [{ active: false, updated_at: expect.any(String) }],
    ])
  })

  it('refuses to remove yourself (case-insensitive)', async () => {
    const res = await call('/roster/ADMIN@example.com', { method: 'DELETE', headers: loginAs(adminProfile()) })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('You cannot remove yourself')
    expect(admin.queriesFor('roster')).toHaveLength(0)
  })

  it('404s for an unknown entry', async () => {
    const res = await call('/roster/ghost@example.com', { method: 'DELETE', headers: loginAs(adminProfile()) })
    expect(res.status).toBe(404)
  })
})
