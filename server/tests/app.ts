import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loginAs, pledgeProfile } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, userDb } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

const { app } = await import('../src/app.js')

beforeEach(resetSupabase)

describe('app', () => {
  it('GET /api/health is public', async () => {
    const res = await call('/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
  })

  it('returns a JSON 404 for unknown routes', async () => {
    const res = await app.request('/nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: 'Route not found' } })
  })

  it('requires auth for unknown /api routes after the public ones', async () => {
    const res = await call('/does-not-exist')
    expect(res.status).toBe(401)
  })

  it('sets secure headers', async () => {
    const res = await call('/health')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN')
  })

  it('allows CORS from configured origins with credentials', async () => {
    const res = await app.request('/api/health', { headers: { Origin: 'http://app.test' } })
    expect(res.headers.get('access-control-allow-origin')).toBe('http://app.test')
    expect(res.headers.get('access-control-allow-credentials')).toBe('true')
  })

  it('does not echo unknown CORS origins', async () => {
    const res = await app.request('/api/health', { headers: { Origin: 'http://evil.test' } })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('answers CORS preflight', async () => {
    const res = await app.request('/api/bookings', {
      method: 'OPTIONS',
      headers: { Origin: 'http://app.test', 'Access-Control-Request-Method': 'POST' },
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('http://app.test')
  })

  describe('error handler', () => {
    it('formats ApiErrors with their code', async () => {
      const res = await call('/profiles/me')
      expect(res.body).toEqual({ error: { code: 'unauthorized', message: 'Not authenticated' } })
    })

    it('hides unexpected errors behind a generic 500', async () => {
      admin.auth.getUser.mockRejectedValueOnce(new Error('network down'))
      const res = await call('/profiles/me', { headers: { Authorization: 'Bearer t' } })
      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: { code: 'internal_error', message: 'Something went wrong' } })
    })

    it('maps unknown database errors to 500 db_error', async () => {
      const headers = loginAs(pledgeProfile())
      userDb.on('pledge_classes', { error: { code: 'XX000', message: 'internal' } })
      const res = await call('/classes', { headers })
      expect(res.status).toBe(500)
      expect(res.body).toEqual({ error: { code: 'db_error', message: 'Database error' } })
    })

    it.each([
      ['23505', 409, 'conflict'],
      ['23P01', 409, 'conflict'],
      ['23503', 400, 'bad_request'],
      ['23514', 400, 'bad_request'],
      ['22P02', 400, 'bad_request'],
      ['42501', 403, 'forbidden'],
      ['PGRST116', 404, 'not_found'],
    ])('maps Postgres error %s to %i', async (code, status, apiCode) => {
      const headers = loginAs(pledgeProfile())
      userDb.on('pledge_classes', { error: { code, message: 'msg' } })
      const res = await call('/classes', { headers })
      expect(res.status).toBe(status)
      expect(res.body.error.code).toBe(apiCode)
    })
  })
})
