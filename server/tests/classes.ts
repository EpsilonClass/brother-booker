import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adminProfile, loginAs, pledgeProfile } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, userDb } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

beforeEach(resetSupabase)

const alpha = { id: 1, name: 'Alpha', seq: 0 }

describe('GET /api/classes', () => {
  it('lists classes ordered by seq for any member via the user client', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('pledge_classes', { data: [alpha] })
    const res = await call('/classes', { headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual([alpha])
    expect(userDb.opArgs('pledge_classes', 'order')).toEqual([['seq']])
  })
})

describe('POST /api/classes', () => {
  it('403s for non-admins', async () => {
    const res = await call('/classes', { method: 'POST', headers: loginAs(pledgeProfile()), body: { name: 'X', seq: 1 } })
    expect(res.status).toBe(403)
  })

  it('creates a class', async () => {
    const headers = loginAs(adminProfile())
    admin.on('pledge_classes', { data: alpha })
    const res = await call('/classes', { method: 'POST', headers, body: { name: '  Alpha  ', seq: 0 } })
    expect(res.status).toBe(201)
    expect(res.body).toEqual(alpha)
    expect(admin.op('pledge_classes', 'insert')).toEqual([{ name: 'Alpha', seq: 0 }])
  })

  it.each([
    [{ name: '', seq: 0 }],
    [{ name: 'X', seq: -1 }],
    [{ name: 'X', seq: 40000 }],
    [{ name: 'X', seq: 1.5 }],
    [{ name: 'X' }],
  ])('400s for invalid body %j', async (body) => {
    const res = await call('/classes', { method: 'POST', headers: loginAs(adminProfile()), body })
    expect(res.status).toBe(400)
  })

  it('409s on a duplicate', async () => {
    const headers = loginAs(adminProfile())
    admin.on('pledge_classes', { error: { code: '23505', message: 'dup', details: 'Key (name)=(Alpha) exists' } })
    const res = await call('/classes', { method: 'POST', headers, body: { name: 'Alpha', seq: 0 } })
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe('Key (name)=(Alpha) exists')
  })
})

describe('PATCH /api/classes/:id', () => {
  it('updates with a partial body', async () => {
    const headers = loginAs(adminProfile())
    admin.on('pledge_classes', { data: { ...alpha, name: 'Beta' } })
    const res = await call('/classes/1', { method: 'PATCH', headers, body: { name: 'Beta' } })
    expect(res.status).toBe(200)
    expect(admin.op('pledge_classes', 'update')).toEqual([{ name: 'Beta' }])
    expect(admin.opArgs('pledge_classes', 'eq')).toEqual([['id', 1]])
  })

  it('404s for an unknown class', async () => {
    const headers = loginAs(adminProfile())
    const res = await call('/classes/99', { method: 'PATCH', headers, body: { name: 'Beta' } })
    expect(res.status).toBe(404)
  })

  it('400s for a non-numeric id', async () => {
    const res = await call('/classes/abc', { method: 'PATCH', headers: loginAs(adminProfile()), body: {} })
    expect(res.status).toBe(400)
  })

  it('403s for non-admins', async () => {
    const res = await call('/classes/1', { method: 'PATCH', headers: loginAs(pledgeProfile()), body: { name: 'B' } })
    expect(res.status).toBe(403)
  })
})

describe('DELETE /api/classes/:id', () => {
  it('deletes and returns 204', async () => {
    const headers = loginAs(adminProfile())
    admin.on('pledge_classes', { data: { id: 1 } })
    const res = await call('/classes/1', { method: 'DELETE', headers })
    expect(res.status).toBe(204)
    expect(res.body).toBeNull()
  })

  it('404s when nothing was deleted', async () => {
    const res = await call('/classes/1', { method: 'DELETE', headers: loginAs(adminProfile()) })
    expect(res.status).toBe(404)
  })

  it('400s when members still reference the class', async () => {
    const headers = loginAs(adminProfile())
    admin.on('pledge_classes', { error: { code: '23503', message: 'fk' } })
    const res = await call('/classes/1', { method: 'DELETE', headers })
    expect(res.status).toBe(400)
  })

  it('403s for non-admins', async () => {
    const res = await call('/classes/1', { method: 'DELETE', headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(403)
  })
})
