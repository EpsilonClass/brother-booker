import { Hono } from 'hono'
import { z } from 'zod'
import { badRequest, dbError, notFound, unwrap, unwrapFound } from '../lib/errors.js'
import { idParam, pagination, uuid, validate } from '../lib/validation.js'
import type { AuthEnv } from '../middleware/auth.js'

/**
 * 1:1 direct messages between a pledge and a brother. Everything runs as the
 * caller (c.var.db); the database enforces who can message whom, the rate
 * limit, and the edit/delete rules.
 *
 * Live updates: subscribe to the private broadcast channel `conversation:<id>`
 * (`{ config: { private: true } }`) and listen for the `message` event. It fires
 * for new, edited and deleted messages. (Postgres-changes on `messages` won't
 * fire: the table isn't in the realtime publication.)
 */
const messageBody = z.object({ body: z.string().trim().min(1).max(4000) })
const messageParam = z.object({ id: uuid, messageId: uuid })

export const conversations = new Hono<AuthEnv>()
  /** The caller's conversations, most recent first, with the other member and an unread flag. */
  .get('/', async (c) => {
    const me = c.var.userId
    const convs = unwrap(
      await c.var.db
        .from('conversations')
        .select('*')
        .order('last_message_at', { ascending: false, nullsFirst: false }),
    )
    if (!convs.length) return c.json([])

    const otherIds = convs.map((cv) => (cv.user_a === me ? cv.user_b : cv.user_a))
    const [people, reads] = await Promise.all([
      c.var.db.from('profiles').select('id, full_name, avatar_path, role').in('id', otherIds).then(unwrap),
      // Both participants' rows: ours for the unread flag, theirs for read receipts (reads_read allows both).
      c.var.db
        .from('conversation_reads')
        .select('conversation_id, user_id, last_read_at')
        .in(
          'conversation_id',
          convs.map((cv) => cv.id),
        )
        .then(unwrap),
    ])
    const personById = new Map(people.map((p) => [p.id, p]))
    // last_read_at defaults to '-infinity' until someone opens the conversation; treat that as never read.
    const readAt = (convId: string, userId: string) => {
      const v = reads.find((r) => r.conversation_id === convId && r.user_id === userId)?.last_read_at as
        | string
        | undefined
      return v && !Number.isNaN(Date.parse(v)) ? v : undefined
    }

    return c.json(
      convs.map((cv) => {
        const otherId = cv.user_a === me ? cv.user_b : cv.user_a
        const lastRead = readAt(cv.id, me)
        return {
          ...cv,
          other: personById.get(otherId) ?? null,
          last_read_at: lastRead ?? null,
          other_last_read_at: readAt(cv.id, otherId) ?? null,
          unread: Boolean(cv.last_message_at && (!lastRead || cv.last_message_at > lastRead)),
        }
      }),
    )
  })

  /** Get-or-create the conversation between the caller and another member (pledge <-> brother only). */
  .post('/', validate('json', z.object({ user_id: uuid })), async (c) => {
    const other = c.req.valid('json').user_id
    if (other === c.var.userId) throw badRequest('You cannot message yourself')
    return c.json(unwrap(await c.var.db.rpc('get_or_create_conversation', { other })))
  })

  /** Messages, newest page first; pass `before` (a created_at) to page back. Returned oldest→newest. */
  .get('/:id/messages', validate('param', idParam), validate('query', pagination), async (c) => {
    const { id } = c.req.valid('param')
    const { limit, before } = c.req.valid('query')
    unwrapFound(await c.var.db.from('conversations').select('id').eq('id', id).maybeSingle(), 'Conversation not found')

    let q = c.var.db
      .from('messages')
      .select('*')
      .eq('conversation_id', id)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (before) q = q.lt('created_at', before)
    const rows = unwrap(await q)
    return c.json({
      messages: rows.reverse(),
      next_before: rows.length === limit ? rows[0].created_at : null,
    })
  })

  .post('/:id/messages', validate('param', idParam), validate('json', messageBody), async (c) => {
    const { id } = c.req.valid('param')
    // sender_id is filled in by the database from the caller's session.
    const { data: message, error } = await c.var.db
      .from('messages')
      .insert({ conversation_id: id, body: c.req.valid('json').body })
      .select()
      .single()
    if (error) throw error.code === '42501' ? notFound('Conversation not found') : dbError(error)

    // Sending a message means you've read the conversation up to it.
    const read = await c.var.db.rpc('mark_read', { conv_id: id })
    if (read.error) throw dbError(read.error)
    return c.json(message, 201)
  })

  /** Edit your own message (within 15 minutes of sending). */
  .patch('/:id/messages/:messageId', validate('param', messageParam), validate('json', messageBody), async (c) => {
    const { id, messageId } = c.req.valid('param')
    const message = unwrap(
      await c.var.db.rpc('edit_message', { p_message_id: messageId, p_body: c.req.valid('json').body }),
    )
    if (message.conversation_id !== id) throw notFound('Message not found')
    return c.json(message)
  })

  /** Delete your own message. The other person sees "Message deleted". */
  .delete('/:id/messages/:messageId', validate('param', messageParam), async (c) => {
    const { id, messageId } = c.req.valid('param')
    const message = unwrap(await c.var.db.rpc('delete_message', { p_message_id: messageId }))
    if (message.conversation_id !== id) throw notFound('Message not found')
    return c.json(message)
  })

  /** Mark the conversation read up to now. */
  .post('/:id/read', validate('param', idParam), async (c) => {
    const { id } = c.req.valid('param')
    const read = await c.var.db.rpc('mark_read', { conv_id: id })
    if (read.error) throw read.error.code === '42501' ? notFound('Conversation not found') : dbError(read.error)
    return c.json(
      unwrapFound(
        await c.var.db
          .from('conversation_reads')
          .select('*')
          .eq('conversation_id', id)
          .eq('user_id', c.var.userId)
          .maybeSingle(),
      ),
    )
  })
