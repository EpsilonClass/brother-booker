import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { createMember } from './helpers/db.js'

async function people() {
  const admin = await createMember({ role: 'brother', admin: true })
  const pledge = await createMember()
  const brother = await createMember({ role: 'brother' })
  return { admin, pledge, brother }
}

describe('exemptions', () => {
  it('admin creates one; only the pair and admins can see it; admin deletes it', async () => {
    const { admin, pledge, brother } = await people()
    const stranger = await createMember()
    const body = { pledge_id: pledge.id, brother_id: brother.id, reason: 'Co-op abroad' }

    const created = await call('/exemptions', { method: 'POST', headers: admin.headers, body: { ...body, reason: ' Co-op abroad ' } })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ ...body, created_by: admin.id })

    expect((await call('/exemptions', { headers: pledge.headers })).body).toEqual([expect.objectContaining(body)])
    expect((await call('/exemptions', { headers: brother.headers })).body).toEqual([expect.objectContaining(body)])
    expect((await call(`/exemptions?pledge_id=${pledge.id}`, { headers: admin.headers })).body).toEqual([
      expect.objectContaining(body),
    ])
    expect((await call(`/exemptions?pledge_id=${pledge.id}`, { headers: stranger.headers })).body).toEqual([])

    const del = await call(`/exemptions/${pledge.id}/${brother.id}`, { method: 'DELETE', headers: admin.headers })
    expect(del.status).toBe(204)
    expect((await call('/exemptions', { headers: pledge.headers })).body).toEqual([])
    expect((await call(`/exemptions/${pledge.id}/${brother.id}`, { method: 'DELETE', headers: admin.headers })).status).toBe(404)
  })

  it('409s a duplicate', async () => {
    const { admin, pledge, brother } = await people()
    const body = { pledge_id: pledge.id, brother_id: brother.id, reason: 'x' }
    await call('/exemptions', { method: 'POST', headers: admin.headers, body })
    expect((await call('/exemptions', { method: 'POST', headers: admin.headers, body })).status).toBe(409)
  })

  it('400s when the roles are wrong', async () => {
    const { admin, pledge, brother } = await people()
    const swapped = await call('/exemptions', {
      method: 'POST',
      headers: admin.headers,
      body: { pledge_id: brother.id, brother_id: pledge.id, reason: 'x' },
    })
    expect(swapped.status).toBe(400)
    expect(swapped.body.error.message).toBe('pledge_id must be a pledge')
  })

  it('400s a reason over the DB limit of 200 characters', async () => {
    const { admin, pledge, brother } = await people()
    const res = await call('/exemptions', {
      method: 'POST',
      headers: admin.headers,
      body: { pledge_id: pledge.id, brother_id: brother.id, reason: 'x'.repeat(300) },
    })
    expect(res.status).toBe(400)
  })

  it('403s non-admins writing', async () => {
    const { pledge, brother } = await people()
    const body = { pledge_id: pledge.id, brother_id: brother.id, reason: 'self-excused' }
    expect((await call('/exemptions', { method: 'POST', headers: pledge.headers, body })).status).toBe(403)
    expect((await call(`/exemptions/${pledge.id}/${brother.id}`, { method: 'DELETE', headers: brother.headers })).status).toBe(403)
  })
})
