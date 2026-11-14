import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adminProfile, brotherProfile, ids, loginAs, pledgeProfile } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, userDb } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

beforeEach(resetSupabase)

describe('GET /api/profiles/me', () => {
  it("returns the caller's profile without another query", async () => {
    const me = brotherProfile()
    const res = await call('/profiles/me', { headers: loginAs(me) })
    expect(res.status).toBe(200)
    expect(res.body).toEqual(me)
    expect(userDb.queries).toHaveLength(0)
  })
})

describe('PATCH /api/profiles/me', () => {
  it('updates bio and avatar via the user client', async () => {
    const headers = loginAs(pledgeProfile())
    const updated = { ...pledgeProfile(), bio: 'hi', avatar_path: `${ids.pledge}/avatar.png` }
    userDb.on('profiles', { data: updated })

    const res = await call('/profiles/me', {
      method: 'PATCH',
      headers,
      body: { bio: 'hi', avatar_path: `${ids.pledge}/avatar.png` },
    })

    expect(res.status).toBe(200)
    expect(res.body).toEqual(updated)
    expect(userDb.op('profiles', 'update')).toEqual([
      { bio: 'hi', avatar_path: `${ids.pledge}/avatar.png`, updated_at: expect.any(String) },
    ])
    expect(userDb.opArgs('profiles', 'eq')).toEqual([['id', ids.pledge]])
  })

  it('allows clearing the avatar', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('profiles', { data: pledgeProfile() })
    const res = await call('/profiles/me', { method: 'PATCH', headers, body: { avatar_path: null } })
    expect(res.status).toBe(200)
    expect(userDb.op('profiles', 'update')[0]).toMatchObject({ avatar_path: null })
  })

  it.each([`${ids.brother}/avatar.png`, 'avatar.png', `${ids.pledge}avatar.png`])(
    'rejects avatar_path %s outside the caller folder',
    async (avatar_path) => {
      const res = await call('/profiles/me', { method: 'PATCH', headers: loginAs(pledgeProfile()), body: { avatar_path } })
      expect(res.status).toBe(400)
      expect(res.body.error.message).toBe('avatar_path must be inside your own folder')
      expect(userDb.queries).toHaveLength(0)
    },
  )

  it('strips identity fields members may not change', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('profiles', { data: pledgeProfile() })
    await call('/profiles/me', { method: 'PATCH', headers, body: { bio: 'x', is_admin: true, role: 'brother' } })
    expect(userDb.op('profiles', 'update')).toEqual([{ bio: 'x', updated_at: expect.any(String) }])
  })

  it('400s for a bio over 2000 chars', async () => {
    const res = await call('/profiles/me', {
      method: 'PATCH',
      headers: loginAs(pledgeProfile()),
      body: { bio: 'x'.repeat(2001) },
    })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/profiles', () => {
  it('lists active members via the user client', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('profiles', { data: [brotherProfile()] })
    const res = await call('/profiles', { headers })
    expect(res.status).toBe(200)
    const [q] = userDb.queriesFor('profiles')
    expect(q.ops).toContainEqual(['eq', ['active', true]])
    expect(q.ops).toContainEqual(['order', ['full_name']])
  })

  it('applies role, class_id and a sanitized name search', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('profiles', { data: [] })
    await call(`/profiles?role=brother&class_id=3&q=${encodeURIComponent('b%o_b')}`, { headers })
    const [q] = userDb.queriesFor('profiles')
    expect(q.ops).toContainEqual(['eq', ['role', 'brother']])
    expect(q.ops).toContainEqual(['eq', ['class_id', 3]])
    expect(q.ops).toContainEqual(['ilike', ['full_name', '%bob%']])
  })

  it('403s include_inactive for non-admins', async () => {
    const res = await call('/profiles?include_inactive=true', { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(403)
  })

  it('lets admins include inactive members via the admin client', async () => {
    const headers = loginAs(adminProfile())
    admin.on('profiles', { data: [] })
    const res = await call('/profiles?include_inactive=true', { headers })
    expect(res.status).toBe(200)
    expect(userDb.queries).toHaveLength(0)
    const q = admin.queriesFor('profiles')[1]
    expect(q.ops.some(([m, a]) => m === 'eq' && a[0] === 'active')).toBe(false)
  })

  it('400s for an invalid role', async () => {
    const res = await call('/profiles?role=alumni', { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/profiles/:id', () => {
  it('uses the user client for members', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('profiles', { data: brotherProfile() })
    const res = await call(`/profiles/${ids.brother}`, { headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual(brotherProfile())
  })

  it('uses the admin client for admins', async () => {
    const headers = loginAs(adminProfile())
    admin.on('profiles', { data: brotherProfile() })
    const res = await call(`/profiles/${ids.brother}`, { headers })
    expect(res.status).toBe(200)
    expect(userDb.queries).toHaveLength(0)
  })

  it('404s when not found or hidden by RLS', async () => {
    const res = await call(`/profiles/${ids.other}`, { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(404)
    expect(res.body.error.message).toBe('Member not found')
  })

  it('400s for a non-UUID id', async () => {
    const res = await call('/profiles/me2', { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/profiles/:id/progress', () => {
  const bro = (n: number) => ({
    id: `0000000${n}-0000-4000-8000-000000000000`,
    full_name: `Brother ${n}`,
    avatar_path: null,
    class_id: 1,
  })
  const [b1, b2, b3, b4, b5] = [1, 2, 3, 4, 5].map(bro)

  function queueProgress() {
    admin.on('profiles', { data: { id: ids.pledge, role: 'pledge' } }, { data: [b1, b2, b3, b4, b5] })
    admin.on('bookings', {
      data: [
        { id: 'k1', brother_id: b1.id, status: 'completed', slot: '' },
        { id: 'k3a', brother_id: b3.id, status: 'pending', slot: '' },
        { id: 'k3b', brother_id: b3.id, status: 'confirmed', slot: '' },
        { id: 'k5', brother_id: b5.id, status: 'completed', slot: '' },
      ],
    })
    admin.on('interview_exemptions', {
      data: [
        { brother_id: b2.id, reason: 'Roommates' },
        { brother_id: b5.id, reason: 'Cousins' },
      ],
    })
  }

  it("computes the pledge's status with every active brother", async () => {
    const headers = loginAs(pledgeProfile())
    queueProgress()

    const res = await call(`/profiles/${ids.pledge}/progress`, { headers })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      total: 5,
      done: 3,
      remaining: 2,
      items: [
        { brother: b1, status: 'completed', booking_id: 'k1', exemption_reason: null },
        { brother: b2, status: 'exempt', booking_id: null, exemption_reason: 'Roommates' },
        { brother: b3, status: 'confirmed', booking_id: 'k3b', exemption_reason: null },
        { brother: b4, status: 'not_started', booking_id: null, exemption_reason: null },
        // completed wins over exempt
        { brother: b5, status: 'completed', booking_id: 'k5', exemption_reason: 'Cousins' },
      ],
    })
    const [bq] = admin.queriesFor('bookings')
    expect(bq.ops).toContainEqual(['in', ['status', ['pending', 'confirmed', 'completed']]])
  })

  it('is visible to admins for any pledge', async () => {
    const headers = loginAs(adminProfile())
    queueProgress()
    const res = await call(`/profiles/${ids.pledge}/progress`, { headers })
    expect(res.status).toBe(200)
  })

  it("403s for another member's progress", async () => {
    const res = await call(`/profiles/${ids.pledge}/progress`, { headers: loginAs(brotherProfile()) })
    expect(res.status).toBe(403)
  })

  it('404s for an unknown member', async () => {
    const res = await call(`/profiles/${ids.other}/progress`, { headers: loginAs(adminProfile()) })
    expect(res.status).toBe(404)
  })

  it('400s for a brother', async () => {
    const headers = loginAs(brotherProfile())
    admin.on('profiles', { data: { id: ids.brother, role: 'brother' } })
    const res = await call(`/profiles/${ids.brother}/progress`, { headers })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('Progress is only tracked for pledges')
  })
})

describe('PATCH /api/profiles/:id', () => {
  it('403s for non-admins', async () => {
    const res = await call(`/profiles/${ids.pledge}`, {
      method: 'PATCH',
      headers: loginAs(pledgeProfile()),
      body: { full_name: 'X' },
    })
    expect(res.status).toBe(403)
  })

  it('lets admins update identity fields', async () => {
    const headers = loginAs(adminProfile())
    admin.on('profiles', { data: { ...pledgeProfile(), role: 'brother' } })
    const res = await call(`/profiles/${ids.pledge}`, {
      method: 'PATCH',
      headers,
      body: { role: 'brother', class_id: 4, is_admin: true, active: true, full_name: ' Pat ' },
    })
    expect(res.status).toBe(200)
    expect(admin.op('profiles', 'update')).toEqual([
      { role: 'brother', class_id: 4, is_admin: true, active: true, full_name: 'Pat', updated_at: expect.any(String) },
    ])
  })

  it.each([[{ is_admin: false }], [{ active: false }]])('refuses self-lockout %j', async (body) => {
    const res = await call(`/profiles/${ids.admin}`, { method: 'PATCH', headers: loginAs(adminProfile()), body })
    expect(res.status).toBe(400)
    expect(admin.op('profiles', 'update')).toHaveLength(0)
  })

  it('allows other self-edits', async () => {
    const headers = loginAs(adminProfile())
    admin.on('profiles', { data: adminProfile() })
    const res = await call(`/profiles/${ids.admin}`, { method: 'PATCH', headers, body: { full_name: 'Ada' } })
    expect(res.status).toBe(200)
  })

  it('404s for an unknown member', async () => {
    const res = await call(`/profiles/${ids.other}`, {
      method: 'PATCH',
      headers: loginAs(adminProfile()),
      body: { full_name: 'X' },
    })
    expect(res.status).toBe(404)
  })
})
