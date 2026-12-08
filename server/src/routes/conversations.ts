import { Hono } from 'hono'
import { z } from 'zod'
import { badRequest, dbError, notFound, unwrap, unwrapFound } from '../lib/errors.js'
import { supabaseAdmin } from '../lib/supabase.js'
import { idParam, pagination, uuid, validate } from '../lib/validation.js'
import type { AuthEnv } from '../middleware/auth.js'

/**
 * 1:1 direct messages. Live updates don't go through this server: database
 * triggers broadcast to private Realtime topics (`conversation:<id>`, `user:<id>`)
 * that the browser subscribes to directly (see client/src/lib/realtime.ts).
 */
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

  /** Get-or-create the conversation between the caller and another member. */
  .post('/', validate('json', z.object({ user_id: uuid })), async (c) => {
    const me = c.var.userId
    const other = c.req.valid('json').user_id
    if (other === me) throw badRequest('You cannot message yourself')

    const { data: target } = await supabaseAdmin.from('profiles').select('active').eq('id', other).maybeSingle()
    if (!target?.active) throw notFound('Member not found')

    const find = () =>
      supabaseAdmin
        .from('conversations')
        .select('*')
        .or(`and(user_a.eq.${me},user_b.eq.${other}),and(user_a.eq.${other},user_b.eq.${me})`)
        .limit(1)
        .maybeSingle()

    const existing = await find()
    if (existing.error) throw dbError(existing.error)
    if (existing.data) return c.json(existing.data)

    // Store the pair in a canonical order so a unique (user_a, user_b) index catches duplicates.
    const [user_a, user_b] = [me, other].sort()
    const created = await supabaseAdmin.from('conversations').insert({ user_a, user_b }).select().single()
    if (created.error?.code === '23505') return c.json(unwrap(await find())) // lost a race
    return c.json(unwrap(created), 201)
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

  .post(
    '/:id/messages',
    validate('param', idParam),
    validate('json', z.object({ body: z.string().trim().min(1).max(4000) })),
    async (c) => {
      const { id } = c.req.valid('param')
      // Insert as the user so the messages_send policy enforces participation.
      // Leave sender_id out: the database fills it from auth.uid(), and users have no
      // insert permission on that column, so sending it is rejected with 42501.
      const { data: message, error } = await c.var.db
        .from('messages')
        .insert({ conversation_id: id, body: c.req.valid('json').body })
        .select()
        .single()
      if (error) throw error.code === '42501' ? notFound('Conversation not found') : dbError(error)

      await Promise.all([
        supabaseAdmin.from('conversations').update({ last_message_at: message.created_at }).eq('id', id),
        supabaseAdmin
          .from('conversation_reads')
          .upsert({ conversation_id: id, user_id: c.var.userId, last_read_at: message.created_at }),
      ])
      return c.json(message, 201)
    },
  )

  /** Mark the conversation read up to now. */
  .post('/:id/read', validate('param', idParam), async (c) => {
    const { id } = c.req.valid('param')
    unwrapFound(await c.var.db.from('conversations').select('id').eq('id', id).maybeSingle(), 'Conversation not found')
    const row = unwrap(
      await supabaseAdmin
        .from('conversation_reads')
        .upsert({ conversation_id: id, user_id: c.var.userId, last_read_at: new Date().toISOString() })
        .select()
        .single(),
    )
    return c.json(row)
  })
