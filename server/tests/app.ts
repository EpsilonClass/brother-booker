import { describe, expect, it } from 'vitest'
import { app } from '../src/app.js'
import { call } from './helpers/request.js'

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
    expect((await call('/does-not-exist')).status).toBe(401)
  })

  it('formats API errors as { error: { code, message } }', async () => {
    const res = await call('/profiles/me')
    expect(res.body).toEqual({ error: { code: 'unauthorized', message: 'Not authenticated' } })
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

  it('answers CORS preflight without auth', async () => {
    const res = await app.request('/api/bookings', {
      method: 'OPTIONS',
      headers: { Origin: 'http://app.test', 'Access-Control-Request-Method': 'POST' },
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('http://app.test')
  })
})
