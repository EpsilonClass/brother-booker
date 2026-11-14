import { Hono } from 'hono'
import { z } from 'zod'
import { unwrap } from '../lib/errors.js'
import { supabaseAdmin } from '../lib/supabase.js'
import { pagination, uuid, validate } from '../lib/validation.js'
import { requireAdmin, type AuthEnv } from '../middleware/auth.js'

export const admin = new Hono<AuthEnv>()
  .use(requireAdmin)

  /** Sent-email audit log. */
  .get(
    '/email-log',
    validate('query', pagination.extend({ booking_id: uuid.optional(), recipient_id: uuid.optional() })),
    async (c) => {
      const { limit, before, booking_id, recipient_id } = c.req.valid('query')
      let q = supabaseAdmin.from('email_log').select('*').order('sent_at', { ascending: false }).limit(limit)
      if (before) q = q.lt('sent_at', before)
      if (booking_id) q = q.eq('booking_id', booking_id)
      if (recipient_id) q = q.eq('recipient_id', recipient_id)
      return c.json(unwrap(await q))
    },
  )
