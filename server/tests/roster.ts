import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { classId, createMember, must, service, tag } from './helpers/db.js'

const profile = async (id: string) =>
  must(service.from('profiles').select('*').eq('id', id).single()) as Promise<Record<string, unknown>>

describe('roster admin gate', () => {
  it.each([
    ['GET', '/roster'],
    ['POST', '/roster'],
    ['PATCH', '/roster/a@northeastern.edu'],
    ['DELETE', '/roster/a@northeastern.edu'],
  ])('%s %s 403s for non-admins', async (method, path) => {
    const m = await createMember({ role: 'brother' })
    const res = await call(path, { method, headers: m.headers, body: method === 'GET' || method === 'DELETE' ? undefined : {} })
    expect(res.status).toBe(403)
  })
})

describe('GET /api/roster', () => {
  it('searches by name or email and filters by role', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const m = await createMember()

    const byName = await call(`/roster?q=${encodeURIComponent(m.full_name)}`, { headers: admin.headers })
    expect(byName.body.map((r: { email: string }) => r.email)).toEqual([m.email])

    const byEmail = await call(`/roster?q=${encodeURIComponent(m.email)}&role=pledge`, { headers: admin.headers })
    expect(byEmail.body.map((r: { email: string }) => r.email)).toEqual([m.email])

    const wrongRole = await call(`/roster?q=${encodeURIComponent(m.email)}&role=brother`, { headers: admin.headers })
    expect(wrongRole.body).toEqual([])
  })
})

describe('POST /api/roster', () => {
  it('adds an entry (email lowercased) that lets the person sign up with a matching profile', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const email = `new-${tag()}@northeastern.edu`
    const class_id = await classId('Epsilon')

    const res = await call('/roster', {
      method: 'POST',
      headers: admin.headers,
      body: { entries: [{ email: email.toUpperCase(), full_name: ' New Person ', class_id, role: 'pledge' }] },
    })
    expect(res.status).toBe(201)
    expect(res.body).toEqual([expect.objectContaining({ email, full_name: 'New Person', added_by: admin.id, is_admin: false })])

    const { data, error } = await service.auth.admin.createUser({ email, email_confirm: true })
    expect(error).toBeNull()
    expect(await profile(data.user!.id)).toMatchObject({ email, full_name: 'New Person', role: 'pledge', class_id })
  })

  it('re-posting an entry updates the roster and the existing profile', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const m = await createMember()
    const res = await call('/roster', {
      method: 'POST',
      headers: admin.headers,
      body: { entries: [{ email: m.email, full_name: 'Changed Name', class_id: m.class_id, role: 'brother' }] },
    })
    expect(res.status).toBe(201)
    expect(await profile(m.id)).toMatchObject({ full_name: 'Changed Name', role: 'brother' })
  })

  it('400s an unknown class', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const res = await call('/roster', {
      method: 'POST',
      headers: admin.headers,
      body: { entries: [{ email: `x-${tag()}@northeastern.edu`, full_name: 'X', class_id: 32000, role: 'pledge' }] },
    })
    expect(res.status).toBe(400)
  })

  it.each([
    [{ entries: [] }],
    [{ entries: [{ email: 'not-an-email', full_name: 'X', class_id: 1, role: 'pledge' }] }],
    [{ entries: [{ email: 'a@northeastern.edu', full_name: 'X', class_id: 1, role: 'alumni' }] }],
  ])('400s invalid body %#', async (body) => {
    const admin = await createMember({ role: 'brother', admin: true })
    expect((await call('/roster', { method: 'POST', headers: admin.headers, body })).status).toBe(400)
  })
})

describe('PATCH /api/roster/:email', () => {
  it('updates the entry and syncs the profile', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const m = await createMember()
    const res = await call(`/roster/${m.email}`, { method: 'PATCH', headers: admin.headers, body: { role: 'brother' } })
    expect(res.status).toBe(200)
    expect(res.body.role).toBe('brother')
    expect(await profile(m.id)).toMatchObject({ role: 'brother' })
  })

  // BUG: `update` is `entry.omit(...).partial()`, but zod 4 still applies is_admin's `.default(false)`
  // after `.partial()`, so a PATCH that omits is_admin silently demotes the member.
  it('changes only the given fields (does not reset is_admin)', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const other = await createMember({ role: 'brother', admin: true })
    const res = await call(`/roster/${other.email}`, { method: 'PATCH', headers: admin.headers, body: { full_name: 'Renamed' } })
    expect(res.status).toBe(200)
    expect(res.body.is_admin).toBe(true)
    expect(await profile(other.id)).toMatchObject({ full_name: 'Renamed', is_admin: true })
  })

  it('404s an unknown entry', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const res = await call(`/roster/ghost-${tag()}@northeastern.edu`, { method: 'PATCH', headers: admin.headers, body: { role: 'brother' } })
    expect(res.status).toBe(404)
  })
})

describe('DELETE /api/roster/:email', () => {
  it('takes them off the roster and deactivates them', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const m = await createMember()
    expect((await call(`/roster/${m.email}`, { method: 'DELETE', headers: admin.headers })).status).toBe(204)
    expect(await must(service.from('roster').select('email').eq('email', m.email))).toEqual([])
    expect(await profile(m.id)).toMatchObject({ active: false })
    expect((await call('/profiles/me', { headers: m.headers })).status).toBe(403)
  })

  it('refuses to remove yourself (case-insensitive)', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const res = await call(`/roster/${admin.email.toUpperCase()}`, { method: 'DELETE', headers: admin.headers })
    expect(res.status).toBe(400)
    expect(await must(service.from('roster').select('email').eq('email', admin.email))).toHaveLength(1)
  })

  it('404s an unknown entry', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    expect((await call(`/roster/ghost-${tag()}@northeastern.edu`, { method: 'DELETE', headers: admin.headers })).status).toBe(404)
  })
})
