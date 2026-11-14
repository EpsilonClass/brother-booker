import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adminProfile, brotherProfile, loginAs, makeProfile, pledgeProfile } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, supabaseModule } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

beforeEach(resetSupabase)

describe('requireAuth', () => {
  it('401s without an Authorization header', async () => {
    const res = await call('/profiles/me')
    expect(res.status).toBe(401)
    expect(res.body).toEqual({ error: { code: 'unauthorized', message: 'Not authenticated' } })
    expect(admin.auth.getUser).not.toHaveBeenCalled()
  })

  it('401s for a non-Bearer Authorization header', async () => {
    const res = await call('/profiles/me', { headers: { Authorization: 'Basic abc' } })
    expect(res.status).toBe(401)
  })

  it('401s when Supabase rejects the token', async () => {
    admin.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'jwt expired' } })
    const res = await call('/profiles/me', { headers: { Authorization: 'Bearer bad' } })
    expect(res.status).toBe(401)
    expect(res.body.error.message).toBe('Invalid or expired session')
    expect(admin.auth.getUser).toHaveBeenCalledWith('bad')
  })

  it('403s when the user has no profile', async () => {
    admin.auth.getUser.mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null })
    const res = await call('/profiles/me', { headers: { Authorization: 'Bearer t' } })
    expect(res.status).toBe(403)
    expect(res.body.error.message).toBe('No member profile for this account')
  })

  it('403s for an inactive member', async () => {
    const headers = loginAs(makeProfile({ active: false }))
    const res = await call('/profiles/me', { headers })
    expect(res.status).toBe(403)
    expect(res.body.error.message).toBe('Your membership is not active')
  })

  it('loads the profile and creates a user-scoped client from the token', async () => {
    const profile = pledgeProfile()
    const headers = loginAs(profile, 'tok-123')
    const res = await call('/profiles/me', { headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual(profile)
    expect(supabaseModule.supabaseForUser).toHaveBeenCalledWith('tok-123')
    expect(admin.opArgs('profiles', 'eq')).toEqual([['id', profile.id]])
  })
})

describe('requireAdmin', () => {
  it('403s for non-admins', async () => {
    const res = await call('/admin/email-log', { headers: loginAs(brotherProfile()) })
    expect(res.status).toBe(403)
    expect(res.body.error.message).toBe('Admins only')
  })

  it('lets admins through', async () => {
    const headers = loginAs(adminProfile())
    admin.on('email_log', { data: [] })
    const res = await call('/admin/email-log', { headers })
    expect(res.status).toBe(200)
  })
})

describe('requireRole', () => {
  it('403s when the caller has the wrong role', async () => {
    const res = await call('/bookings', {
      method: 'POST',
      headers: loginAs(brotherProfile()),
      body: {},
    })
    expect(res.status).toBe(403)
    expect(res.body.error.message).toBe('Only pledges can do this')
  })
})
