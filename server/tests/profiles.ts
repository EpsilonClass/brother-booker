import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { createMember, missingId, must, service } from './helpers/db.js'

describe('PATCH /api/profiles/me (user client + column grants + check constraints)', () => {
  // MISMATCH: the route sets `updated_at`, but authenticated users are only granted
  // UPDATE (full_name, bio, avatar_path) on profiles, so Postgres rejects the whole update (42501 → 403).
  it('lets a member edit their bio', async () => {
    const m = await createMember()
    const res = await call('/profiles/me', { method: 'PATCH', headers: m.headers, body: { bio: 'Ask me about co-op' } })
    expect(res.status).toBe(200)
    expect(res.body.bio).toBe('Ask me about co-op')
  })

  // MISMATCH: the DB requires `avatars/<id>/...` (profiles_avatar_in_own_folder and the storage
  // policies), but the route only accepts paths starting with `<id>/`.
  it('accepts an avatar path in the folder the storage policy allows', async () => {
    const m = await createMember()
    const avatar_path = `avatars/${m.id}/me.png`
    const res = await call('/profiles/me', { method: 'PATCH', headers: m.headers, body: { avatar_path } })
    expect(res.status).toBe(200)
    expect(res.body.avatar_path).toBe(avatar_path)
  })

  // MISMATCH: the API allows 2000 characters, the DB allows 500.
  it('rejects a bio over the DB limit with a 400', async () => {
    const m = await createMember()
    const res = await call('/profiles/me', { method: 'PATCH', headers: m.headers, body: { bio: 'x'.repeat(600) } })
    expect(res.status).toBe(400)
  })
})

describe('profile visibility (RLS)', () => {
  it('hides deactivated members from the directory but not from admins', async () => {
    const viewer = await createMember()
    const admin = await createMember({ role: 'brother', admin: true })
    const gone = await createMember({ role: 'brother', active: false })
    const q = encodeURIComponent(gone.full_name)

    const asMember = await call(`/profiles?q=${q}`, { headers: viewer.headers })
    expect(asMember.status).toBe(200)
    expect(asMember.body).toEqual([])

    const asAdmin = await call(`/profiles?q=${q}&include_inactive=true`, { headers: admin.headers })
    expect(asAdmin.body.map((p: { id: string }) => p.id)).toEqual([gone.id])

    expect((await call(`/profiles/${gone.id}`, { headers: viewer.headers })).status).toBe(404)
    expect((await call(`/profiles/${gone.id}`, { headers: admin.headers })).status).toBe(200)
  })

  it('filters active members by role and name', async () => {
    const viewer = await createMember()
    const bro = await createMember({ role: 'brother' })
    const res = await call(`/profiles?role=brother&q=${encodeURIComponent(bro.full_name)}`, { headers: viewer.headers })
    expect(res.body.map((p: { id: string }) => p.id)).toEqual([bro.id])
  })
})

describe('admin PATCH /api/profiles/:id', () => {
  it('updates identity fields via the service client', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const pledge = await createMember()
    const res = await call(`/profiles/${pledge.id}`, {
      method: 'PATCH',
      headers: admin.headers,
      body: { role: 'brother', full_name: 'Renamed Person' },
    })
    expect(res.status).toBe(200)
    const row = await must(service.from('profiles').select('role, full_name').eq('id', pledge.id).single())
    expect(row).toEqual({ role: 'brother', full_name: 'Renamed Person' })
  })
})

describe('GET /api/profiles/:id/progress', () => {
  it("reports this pledge's status with each brother", async () => {
    const pledge = await createMember()
    const b1 = await createMember({ role: 'brother' })
    const b2 = await createMember({ role: 'brother' })
    await must(
      service.from('interview_exemptions').insert({ pledge_id: pledge.id, brother_id: b2.id, reason: 'Co-op abroad' }),
    )

    const res = await call(`/profiles/${pledge.id}/progress`, { headers: pledge.headers })

    expect(res.status).toBe(200)
    const byId = new Map(res.body.items.map((i: { brother: { id: string } }) => [i.brother.id, i]))
    expect(byId.get(b1.id)).toMatchObject({ status: 'not_started' })
    expect(byId.get(b2.id)).toMatchObject({ status: 'exempt', exemption_reason: 'Co-op abroad' })
    expect(res.body.total).toBe(res.body.items.length)
  })

  it("403s for someone else's progress", async () => {
    const pledge = await createMember()
    const other = await createMember()
    expect((await call(`/profiles/${pledge.id}/progress`, { headers: other.headers })).status).toBe(403)
  })
})

describe('profile validation and permissions', () => {
  it('GET /me returns the caller', async () => {
    const m = await createMember()
    expect((await call('/profiles/me', { headers: m.headers })).body.id).toBe(m.id)
  })

  it("400s an avatar path in someone else's folder", async () => {
    const m = await createMember()
    const other = await createMember()
    const res = await call('/profiles/me', {
      method: 'PATCH',
      headers: m.headers,
      body: { avatar_path: `avatars/${other.id}/me.png` },
    })
    expect(res.status).toBe(400)
  })

  it('ignores identity fields in a self-update', async () => {
    const m = await createMember()
    await call('/profiles/me', { method: 'PATCH', headers: m.headers, body: { is_admin: true, role: 'brother' } })
    expect(await must(service.from('profiles').select('is_admin, role').eq('id', m.id).single())).toEqual({
      is_admin: false,
      role: 'pledge',
    })
  })

  it('403s include_inactive for non-admins', async () => {
    const m = await createMember()
    expect((await call('/profiles?include_inactive=true', { headers: m.headers })).status).toBe(403)
  })

  it('admins cannot lock themselves out', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    for (const body of [{ is_admin: false }, { active: false }]) {
      expect((await call(`/profiles/${admin.id}`, { method: 'PATCH', headers: admin.headers, body })).status).toBe(400)
    }
  })

  it('403s non-admin edits of other profiles and 404s unknown ones for admins', async () => {
    const m = await createMember()
    const admin = await createMember({ role: 'brother', admin: true })
    expect((await call(`/profiles/${admin.id}`, { method: 'PATCH', headers: m.headers, body: { full_name: 'X' } })).status).toBe(403)
    expect((await call(`/profiles/${missingId()}`, { method: 'PATCH', headers: admin.headers, body: { full_name: 'X' } })).status).toBe(404)
  })

  it('400s progress for a brother', async () => {
    const bro = await createMember({ role: 'brother' })
    expect((await call(`/profiles/${bro.id}/progress`, { headers: bro.headers })).status).toBe(400)
  })
})
