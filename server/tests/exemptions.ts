import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adminProfile, brotherProfile, ids, loginAs, pledgeProfile } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, userDb } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

beforeEach(resetSupabase)

const exemption = { pledge_id: ids.pledge, brother_id: ids.brother, reason: 'Cousins', created_by: ids.admin }

describe('GET /api/exemptions', () => {
  it('lists via the user client (RLS-scoped), newest first', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('interview_exemptions', { data: [exemption] })
    const res = await call('/exemptions', { headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual([exemption])
    expect(userDb.opArgs('interview_exemptions', 'order')).toEqual([['created_at', { ascending: false }]])
    expect(admin.queriesFor('interview_exemptions')).toHaveLength(0)
  })

  it('filters by pledge_id and brother_id', async () => {
    const headers = loginAs(adminProfile())
    userDb.on('interview_exemptions', { data: [] })
    await call(`/exemptions?pledge_id=${ids.pledge}&brother_id=${ids.brother}`, { headers })
    expect(userDb.opArgs('interview_exemptions', 'eq')).toEqual([
      ['pledge_id', ids.pledge],
      ['brother_id', ids.brother],
    ])
  })

  it('400s for a non-UUID filter', async () => {
    const res = await call('/exemptions?pledge_id=abc', { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(400)
  })
})

describe('POST /api/exemptions', () => {
  const body = { pledge_id: ids.pledge, brother_id: ids.brother, reason: '  Cousins ' }

  it('403s for non-admins', async () => {
    const res = await call('/exemptions', { method: 'POST', headers: loginAs(brotherProfile()), body })
    expect(res.status).toBe(403)
  })

  it('creates an exemption after checking roles', async () => {
    const headers = loginAs(adminProfile())
    admin.on('profiles', {
      data: [
        { id: ids.pledge, role: 'pledge' },
        { id: ids.brother, role: 'brother' },
      ],
    })
    admin.on('interview_exemptions', { data: exemption })

    const res = await call('/exemptions', { method: 'POST', headers, body })

    expect(res.status).toBe(201)
    expect(res.body).toEqual(exemption)
    expect(admin.op('interview_exemptions', 'insert')).toEqual([
      { pledge_id: ids.pledge, brother_id: ids.brother, reason: 'Cousins', created_by: ids.admin },
    ])
  })

  it('400s when pledge_id is not a pledge', async () => {
    const headers = loginAs(adminProfile())
    admin.on('profiles', {
      data: [
        { id: ids.pledge, role: 'brother' },
        { id: ids.brother, role: 'brother' },
      ],
    })
    const res = await call('/exemptions', { method: 'POST', headers, body })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('pledge_id must be a pledge')
  })

  it('400s when brother_id is not a brother or missing', async () => {
    const headers = loginAs(adminProfile())
    admin.on('profiles', { data: [{ id: ids.pledge, role: 'pledge' }] })
    const res = await call('/exemptions', { method: 'POST', headers, body })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('brother_id must be a brother')
  })

  it('409s when the exemption already exists', async () => {
    const headers = loginAs(adminProfile())
    admin.on('profiles', {
      data: [
        { id: ids.pledge, role: 'pledge' },
        { id: ids.brother, role: 'brother' },
      ],
    })
    admin.on('interview_exemptions', { error: { code: '23505', message: 'duplicate' } })
    const res = await call('/exemptions', { method: 'POST', headers, body })
    expect(res.status).toBe(409)
  })

  it.each([
    [{ ...body, reason: '' }],
    [{ ...body, reason: 'x'.repeat(501) }],
    [{ ...body, pledge_id: 'nope' }],
    [{ pledge_id: ids.pledge, brother_id: ids.brother }],
  ])('400s for invalid body %#', async (b) => {
    const res = await call('/exemptions', { method: 'POST', headers: loginAs(adminProfile()), body: b })
    expect(res.status).toBe(400)
  })
})

describe('DELETE /api/exemptions/:pledge_id/:brother_id', () => {
  it('deletes the pair', async () => {
    const headers = loginAs(adminProfile())
    admin.on('interview_exemptions', { data: { pledge_id: ids.pledge } })
    const res = await call(`/exemptions/${ids.pledge}/${ids.brother}`, { method: 'DELETE', headers })
    expect(res.status).toBe(204)
    expect(admin.opArgs('interview_exemptions', 'eq')).toEqual([
      ['pledge_id', ids.pledge],
      ['brother_id', ids.brother],
    ])
  })

  it('404s when the pair does not exist', async () => {
    const res = await call(`/exemptions/${ids.pledge}/${ids.brother}`, {
      method: 'DELETE',
      headers: loginAs(adminProfile()),
    })
    expect(res.status).toBe(404)
    expect(res.body.error.message).toBe('Exemption not found')
  })

  it('403s for non-admins', async () => {
    const res = await call(`/exemptions/${ids.pledge}/${ids.brother}`, {
      method: 'DELETE',
      headers: loginAs(pledgeProfile()),
    })
    expect(res.status).toBe(403)
  })
})
