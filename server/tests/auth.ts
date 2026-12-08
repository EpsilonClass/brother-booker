import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { createMember, mintToken } from './helpers/db.js'

describe('auth against local Supabase', () => {
  it('accepts a real member token and returns the profile built from the roster', async () => {
    const m = await createMember({ role: 'brother' })
    const res = await call('/profiles/me', { headers: m.headers })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      id: m.id,
      email: m.email,
      full_name: m.full_name,
      class_id: m.class_id,
      role: 'brother',
      is_admin: false,
      active: true,
    })
  })

  it('copies is_admin from the roster', async () => {
    const m = await createMember({ role: 'brother', admin: true })
    const res = await call('/profiles/me', { headers: m.headers })
    expect(res.body.is_admin).toBe(true)
  })

  it('403s a deactivated member', async () => {
    const m = await createMember({ active: false })
    const res = await call('/profiles/me', { headers: m.headers })
    expect(res.status).toBe(403)
    expect(res.body.error.message).toBe('Your membership is not active')
  })

  it('401s a token signed with the wrong secret', async () => {
    const m = await createMember()
    const forged = mintToken(m.id, m.email, 'not-the-real-secret-not-the-real-secret')
    const res = await call('/profiles/me', { headers: { Authorization: `Bearer ${forged}` } })
    expect(res.status).toBe(401)
  })

  it('401s a validly signed token for a user that does not exist', async () => {
    const token = mintToken('00000000-0000-4000-8000-00000000dead', 'ghost@northeastern.edu')
    const res = await call('/profiles/me', { headers: { Authorization: `Bearer ${token}` } })
    expect(res.status).toBe(401)
  })
})

describe('auth header handling', () => {
  it('401s with no Authorization header', async () => {
    const res = await call('/profiles/me')
    expect(res.status).toBe(401)
    expect(res.body.error.message).toBe('Not authenticated')
  })

  it('401s a non-Bearer header', async () => {
    const m = await createMember()
    expect((await call('/profiles/me', { headers: { Authorization: `Basic ${m.token}` } })).status).toBe(401)
  })
})

describe('role gates', () => {
  it('requireAdmin: 403s non-admins, lets admins through', async () => {
    const m = await createMember({ role: 'brother' })
    const admin = await createMember({ role: 'brother', admin: true })
    expect((await call('/admin/email-log', { headers: m.headers })).body.error.message).toBe('Admins only')
    expect((await call('/admin/email-log', { headers: admin.headers })).status).toBe(200)
  })

  it('requireRole: only pledges can request bookings', async () => {
    const bro = await createMember({ role: 'brother' })
    const res = await call('/bookings', { method: 'POST', headers: bro.headers, body: {} })
    expect(res.status).toBe(403)
    expect(res.body.error.message).toBe('Only pledges can do this')
  })
})
