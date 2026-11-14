import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ids, loginAs, pledgeProfile } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase, userDb } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

beforeEach(resetSupabase)

const conv = (overrides: Record<string, unknown> = {}) => ({
  id: ids.conversation,
  user_a: ids.pledge,
  user_b: ids.brother,
  last_message_at: '2026-11-10T12:00:00.000Z',
  ...overrides,
})

describe('GET /api/conversations', () => {
  it('returns [] when there are none', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('conversations', { data: [] })
    const res = await call('/conversations', { headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual([])
    expect(userDb.queriesFor('profiles')).toHaveLength(0)
  })

  it('attaches the other member and computes unread', async () => {
    const headers = loginAs(pledgeProfile())
    const c1 = conv() // read after last message
    const c2 = conv({ id: 'c2', user_a: ids.other, user_b: ids.pledge }) // read before last message
    const c3 = conv({ id: 'c3', user_b: ids.admin }) // never read
    const c4 = conv({ id: 'c4', user_b: ids.booking, last_message_at: null }) // no messages
    userDb.on('conversations', { data: [c1, c2, c3, c4] })
    const bob = { id: ids.brother, full_name: 'Bob', avatar_path: null, role: 'brother' }
    const otto = { id: ids.other, full_name: 'Otto', avatar_path: null, role: 'brother' }
    userDb.on('profiles', { data: [bob, otto] })
    userDb.on('conversation_reads', {
      data: [
        { conversation_id: c1.id, last_read_at: '2026-11-11T00:00:00.000Z' },
        { conversation_id: 'c2', last_read_at: '2026-11-09T00:00:00.000Z' },
      ],
    })

    const res = await call('/conversations', { headers })

    expect(res.body).toEqual([
      { ...c1, other: bob, last_read_at: '2026-11-11T00:00:00.000Z', unread: false },
      { ...c2, other: otto, last_read_at: '2026-11-09T00:00:00.000Z', unread: true },
      { ...c3, other: null, last_read_at: null, unread: true },
      { ...c4, other: null, last_read_at: null, unread: false },
    ])
    expect(userDb.opArgs('conversations', 'order')).toEqual([
      ['last_message_at', { ascending: false, nullsFirst: false }],
    ])
    expect(userDb.opArgs('profiles', 'in')).toEqual([['id', [ids.brother, ids.other, ids.admin, ids.booking]]])
    expect(userDb.queriesFor('conversation_reads')[0].ops).toContainEqual(['eq', ['user_id', ids.pledge]])
  })
})

describe('POST /api/conversations', () => {
  it('400s when messaging yourself', async () => {
    const res = await call('/conversations', {
      method: 'POST',
      headers: loginAs(pledgeProfile()),
      body: { user_id: ids.pledge },
    })
    expect(res.status).toBe(400)
  })

  it.each([
    ['missing', null],
    ['inactive', { active: false }],
  ])('404s for a %s member', async (_l, target) => {
    const headers = loginAs(pledgeProfile())
    admin.on('profiles', { data: target })
    const res = await call('/conversations', { method: 'POST', headers, body: { user_id: ids.brother } })
    expect(res.status).toBe(404)
  })

  it('returns an existing conversation with 200', async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('profiles', { data: { active: true } })
    admin.on('conversations', { data: conv() })
    const res = await call('/conversations', { method: 'POST', headers, body: { user_id: ids.brother } })
    expect(res.status).toBe(200)
    expect(res.body).toEqual(conv())
    expect(admin.op('conversations', 'insert')).toHaveLength(0)
    expect(admin.op('conversations', 'or')).toEqual([
      `and(user_a.eq.${ids.pledge},user_b.eq.${ids.brother}),and(user_a.eq.${ids.brother},user_b.eq.${ids.pledge})`,
    ])
  })

  it('creates one with the pair in canonical order', async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('profiles', { data: { active: true } })
    admin.on('conversations', { data: null }, { data: conv() })
    const res = await call('/conversations', { method: 'POST', headers, body: { user_id: ids.brother } })
    expect(res.status).toBe(201)
    // ids.pledge (1111…) sorts before ids.brother (2222…)
    expect(admin.op('conversations', 'insert')).toEqual([{ user_a: ids.pledge, user_b: ids.brother }])
  })

  it('sorts so the smaller id is user_a regardless of who starts it', async () => {
    const headers = loginAs({ ...pledgeProfile(), id: ids.other })
    admin.on('profiles', { data: { active: true } })
    admin.on('conversations', { data: null }, { data: conv() })
    await call('/conversations', { method: 'POST', headers, body: { user_id: ids.brother } })
    expect(admin.op('conversations', 'insert')).toEqual([{ user_a: ids.brother, user_b: ids.other }])
  })

  it('returns the winner when it loses a creation race', async () => {
    const headers = loginAs(pledgeProfile())
    admin.on('profiles', { data: { active: true } })
    admin.on('conversations', { data: null }, { error: { code: '23505', message: 'dup' } }, { data: conv() })
    const res = await call('/conversations', { method: 'POST', headers, body: { user_id: ids.brother } })
    expect(res.status).toBe(200)
    expect(res.body).toEqual(conv())
  })

  it('400s for a non-UUID user_id', async () => {
    const res = await call('/conversations', { method: 'POST', headers: loginAs(pledgeProfile()), body: { user_id: 'x' } })
    expect(res.status).toBe(400)
  })
})

describe('GET /api/conversations/:id/messages', () => {
  const msg = (n: number) => ({ id: `m${n}`, created_at: `2026-11-10T12:00:0${n}.000Z`, body: `#${n}` })

  it('404s when the caller is not a participant', async () => {
    const res = await call(`/conversations/${ids.conversation}/messages`, { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(404)
    expect(res.body.error.message).toBe('Conversation not found')
  })

  it('returns oldest→newest with next_before when the page is full', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('conversations', { data: { id: ids.conversation } })
    userDb.on('messages', { data: [msg(3), msg(2)] }) // DB returns newest first
    const res = await call(`/conversations/${ids.conversation}/messages?limit=2`, { headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ messages: [msg(2), msg(3)], next_before: msg(2).created_at })
    const [q] = userDb.queriesFor('messages')
    expect(q.ops).toContainEqual(['order', ['created_at', { ascending: false }]])
    expect(q.ops).toContainEqual(['limit', [2]])
  })

  it('returns next_before null on the last page and honors before', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('conversations', { data: { id: ids.conversation } })
    userDb.on('messages', { data: [msg(1)] })
    const before = '2026-11-10T12:00:02.000Z'
    const res = await call(`/conversations/${ids.conversation}/messages?before=${before}`, { headers })
    expect(res.body.next_before).toBeNull()
    expect(userDb.opArgs('messages', 'lt')).toEqual([['created_at', before]])
  })
})

describe('POST /api/conversations/:id/messages', () => {
  it('inserts as the user, then bumps last_message_at and the sender read marker', async () => {
    const headers = loginAs(pledgeProfile())
    const message = { id: 'm1', conversation_id: ids.conversation, sender_id: ids.pledge, body: 'hey', created_at: '2026-11-10T12:00:00.000Z' }
    userDb.on('messages', { data: message })

    const res = await call(`/conversations/${ids.conversation}/messages`, {
      method: 'POST',
      headers,
      body: { body: '  hey  ' },
    })

    expect(res.status).toBe(201)
    expect(res.body).toEqual(message)
    expect(userDb.op('messages', 'insert')).toEqual([
      { conversation_id: ids.conversation, sender_id: ids.pledge, body: 'hey' },
    ])
    expect(admin.op('conversations', 'update')).toEqual([{ last_message_at: message.created_at }])
    expect(admin.op('conversation_reads', 'upsert')).toEqual([
      { conversation_id: ids.conversation, user_id: ids.pledge, last_read_at: message.created_at },
    ])
  })

  it('404s when RLS rejects the insert (not a participant)', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('messages', { error: { code: '42501', message: 'rls' } })
    const res = await call(`/conversations/${ids.conversation}/messages`, { method: 'POST', headers, body: { body: 'x' } })
    expect(res.status).toBe(404)
    expect(admin.queriesFor('conversations')).toHaveLength(0)
  })

  it.each([[''], ['   '], ['x'.repeat(5001)]])('400s for an invalid body %#', async (body) => {
    const res = await call(`/conversations/${ids.conversation}/messages`, {
      method: 'POST',
      headers: loginAs(pledgeProfile()),
      body: { body },
    })
    expect(res.status).toBe(400)
  })
})

describe('POST /api/conversations/:id/read', () => {
  it('upserts the read marker to now', async () => {
    const headers = loginAs(pledgeProfile())
    userDb.on('conversations', { data: { id: ids.conversation } })
    const row = { conversation_id: ids.conversation, user_id: ids.pledge, last_read_at: 'now' }
    admin.on('conversation_reads', { data: row })
    const res = await call(`/conversations/${ids.conversation}/read`, { method: 'POST', headers })
    expect(res.status).toBe(200)
    expect(res.body).toEqual(row)
    const [upsert] = admin.op('conversation_reads', 'upsert') as { last_read_at: string }[]
    expect(Math.abs(new Date(upsert.last_read_at).getTime() - Date.now())).toBeLessThan(5000)
  })

  it('404s for a conversation the caller is not in', async () => {
    const res = await call(`/conversations/${ids.conversation}/read`, { method: 'POST', headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(404)
    expect(admin.queriesFor('conversation_reads')).toHaveLength(0)
  })
})
