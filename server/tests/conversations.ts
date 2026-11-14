import { describe, expect, it } from 'vitest'
import { call } from './helpers/request.js'
import { createMember, must, service } from './helpers/db.js'

async function pair() {
  const a = await createMember()
  const b = await createMember({ role: 'brother' })
  const { body: conv } = await call('/conversations', { method: 'POST', headers: a.headers, body: { user_id: b.id } })
  return { a, b, conv }
}

/** Insert a message with the service client (independent of the send route). */
async function seedMessage(conversationId: string, senderId: string, body: string) {
  return must(
    service.from('messages').insert({ conversation_id: conversationId, sender_id: senderId, body }).select().single(),
  ) as Promise<{ id: string; created_at: string }>
}

describe('POST /api/conversations', () => {
  it('creates once and returns the same row from either side', async () => {
    const a = await createMember()
    const b = await createMember({ role: 'brother' })

    const first = await call('/conversations', { method: 'POST', headers: a.headers, body: { user_id: b.id } })
    expect(first.status).toBe(201)
    expect([first.body.user_a, first.body.user_b].sort()).toEqual([a.id, b.id].sort())

    const again = await call('/conversations', { method: 'POST', headers: a.headers, body: { user_id: b.id } })
    expect(again.status).toBe(200)
    expect(again.body.id).toBe(first.body.id)

    const reverse = await call('/conversations', { method: 'POST', headers: b.headers, body: { user_id: a.id } })
    expect(reverse.body.id).toBe(first.body.id)
  })

  it('400s for yourself and 404s for a deactivated member', async () => {
    const a = await createMember()
    const gone = await createMember({ active: false })
    expect((await call('/conversations', { method: 'POST', headers: a.headers, body: { user_id: a.id } })).status).toBe(400)
    expect((await call('/conversations', { method: 'POST', headers: a.headers, body: { user_id: gone.id } })).status).toBe(404)
  })
})

describe('messages', () => {
  // MISMATCH: the route inserts `sender_id`, but authenticated users are only granted
  // INSERT (conversation_id, body) on messages (sender_id comes from its auth.uid() default).
  // Postgres rejects the insert (42501), which the route turns into 404 for everyone.
  it('a participant can send a message', async () => {
    const { a, conv } = await pair()
    const res = await call(`/conversations/${conv.id}/messages`, { method: 'POST', headers: a.headers, body: { body: 'hey' } })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ conversation_id: conv.id, sender_id: a.id, body: 'hey' })
  })

  it("an outsider can't send", async () => {
    const { conv } = await pair()
    const outsider = await createMember()
    const res = await call(`/conversations/${conv.id}/messages`, {
      method: 'POST',
      headers: outsider.headers,
      body: { body: 'hi' },
    })
    expect(res.status).toBe(404)
  })

  it('participants read messages oldest→newest with paging; outsiders get 404', async () => {
    const { a, b, conv } = await pair()
    const outsider = await createMember()
    await seedMessage(conv.id, a.id, 'one')
    await seedMessage(conv.id, b.id, 'two')
    await seedMessage(conv.id, a.id, 'three')

    const page1 = await call(`/conversations/${conv.id}/messages?limit=2`, { headers: b.headers })
    expect(page1.status).toBe(200)
    expect(page1.body.messages.map((m: { body: string }) => m.body)).toEqual(['two', 'three'])
    expect(page1.body.next_before).toEqual(expect.any(String))

    const page2 = await call(
      `/conversations/${conv.id}/messages?limit=2&before=${encodeURIComponent(page1.body.next_before)}`,
      { headers: b.headers },
    )
    expect(page2.body.messages.map((m: { body: string }) => m.body)).toEqual(['one'])
    expect(page2.body.next_before).toBeNull()

    expect((await call(`/conversations/${conv.id}/messages`, { headers: outsider.headers })).status).toBe(404)
  })
})

describe('GET /api/conversations + read markers', () => {
  it('shows unread until the conversation is marked read', async () => {
    const { a, b, conv } = await pair()
    await seedMessage(conv.id, a.id, 'ping') // trigger bumps last_message_at

    const before = await call('/conversations', { headers: b.headers })
    const row = before.body.find((c: { id: string }) => c.id === conv.id)
    expect(row).toMatchObject({ other: { id: a.id }, unread: true })
    expect(row.last_message_at).toEqual(expect.any(String))

    expect((await call(`/conversations/${conv.id}/read`, { method: 'POST', headers: b.headers })).status).toBe(200)

    const after = await call('/conversations', { headers: b.headers })
    expect(after.body.find((c: { id: string }) => c.id === conv.id)).toMatchObject({ unread: false })
  })

  it("does not list other people's conversations", async () => {
    const { conv } = await pair()
    const outsider = await createMember()
    const res = await call('/conversations', { headers: outsider.headers })
    expect(res.body.find((c: { id: string }) => c.id === conv.id)).toBeUndefined()
    expect((await call(`/conversations/${conv.id}/read`, { method: 'POST', headers: outsider.headers })).status).toBe(404)
  })
})

describe('message validation', () => {
  it.each([[''], ['   '], ['x'.repeat(5001)]])('400s an invalid body %#', async (body) => {
    const { a, conv } = await pair()
    const res = await call(`/conversations/${conv.id}/messages`, { method: 'POST', headers: a.headers, body: { body } })
    expect(res.status).toBe(400)
  })
})
