import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { classId, createMember, tag } from './helpers/db.js'

const randomSeq = () => 1000 + Math.floor(Math.random() * 30000)

describe('GET /api/classes', () => {
  it('lists the seeded classes oldest first', async () => {
    const m = await createMember()
    const res = await call('/classes', { headers: m.headers })
    expect(res.status).toBe(200)
    expect(res.body.slice(0, 5).map((c: { name: string }) => c.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Delta',
      'Epsilon',
    ])
  })
})

describe('admin class management', () => {
  it('creates, renames and deletes a class', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const name = `Class ${tag()}`

    const created = await call('/classes', { method: 'POST', headers: admin.headers, body: { name: ` ${name} `, seq: randomSeq() } })
    expect(created.status).toBe(201)
    expect(created.body.name).toBe(name)

    const renamed = await call(`/classes/${created.body.id}`, { method: 'PATCH', headers: admin.headers, body: { name: `${name}!` } })
    expect(renamed.status).toBe(200)
    expect(renamed.body.name).toBe(`${name}!`)

    expect((await call(`/classes/${created.body.id}`, { method: 'DELETE', headers: admin.headers })).status).toBe(204)
    expect((await call(`/classes/${created.body.id}`, { method: 'DELETE', headers: admin.headers })).status).toBe(404)
  })

  it('409s a duplicate name', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const name = `Class ${tag()}`
    await call('/classes', { method: 'POST', headers: admin.headers, body: { name, seq: randomSeq() } })
    const dup = await call('/classes', { method: 'POST', headers: admin.headers, body: { name, seq: randomSeq() } })
    expect(dup.status).toBe(409)
  })

  it('400s deleting a class members still belong to', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    const res = await call(`/classes/${await classId('Epsilon')}`, { method: 'DELETE', headers: admin.headers })
    expect(res.status).toBe(400)
  })

  it('404s renaming a class that does not exist', async () => {
    const admin = await createMember({ role: 'brother', admin: true })
    expect((await call('/classes/32000', { method: 'PATCH', headers: admin.headers, body: { name: 'X' } })).status).toBe(404)
  })

  it.each([
    [{ name: 'x'.repeat(60), seq: 31000 }], // DB limit is 40
    [{ name: '', seq: 1 }],
    [{ name: 'X', seq: -1 }],
    [{ name: 'X' }],
  ])('400s invalid body %#', async (body) => {
    const admin = await createMember({ role: 'brother', admin: true })
    expect((await call('/classes', { method: 'POST', headers: admin.headers, body })).status).toBe(400)
  })

  it('403s non-admins', async () => {
    const m = await createMember({ role: 'brother' })
    expect((await call('/classes', { method: 'POST', headers: m.headers, body: { name: 'X', seq: 1 } })).status).toBe(403)
    expect((await call('/classes/1', { method: 'PATCH', headers: m.headers, body: { name: 'X' } })).status).toBe(403)
    expect((await call('/classes/1', { method: 'DELETE', headers: m.headers })).status).toBe(403)
  })
})
