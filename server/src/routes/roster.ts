import { Hono } from 'hono'
import { z } from 'zod'
import { unwrap, unwrapFound } from '../lib/errors.js'
import { supabaseAdmin } from '../lib/supabase.js'
import { validate } from '../lib/validation.js'
import { requireAdmin, type AuthEnv } from '../middleware/auth.js'

const role = z.enum(['pledge', 'brother'])
const entry = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  full_name: z.string().trim().min(1).max(200),
  class_id: z.number().int(),
  role,
  is_admin: z.boolean().default(false),
})
const update = entry.omit({ email: true }).partial()
const emailParam = z.object({ email: z.email() })

/** Keep an existing profile in sync when its roster entry changes. */
async function syncProfile(email: string, fields: Record<string, unknown>) {
  if (Object.keys(fields).length === 0) return
  unwrap(
    await supabaseAdmin
      .from('profiles')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('email', email),
  )
}

/**
 * The roster is the allow-list of who may sign up. Admin only.
 */
export const roster = new Hono<AuthEnv>()
  .use(requireAdmin)

  .get(
    '/',
    validate(
      'query',
      z.object({ class_id: z.coerce.number().int().optional(), role: role.optional(), q: z.string().optional() }),
    ),
    async (c) => {
      const { class_id, role, q } = c.req.valid('query')
      let query = c.var.db.from('roster').select('*').order('full_name')
      if (class_id !== undefined) query = query.eq('class_id', class_id)
      if (role) query = query.eq('role', role)
      if (q) query = query.or(`full_name.ilike.%${q.replace(/[,()%]/g, '')}%,email.ilike.%${q.replace(/[,()%]/g, '')}%`)
      return c.json(unwrap(await query))
    },
  )

  /** Add or update one or many roster entries (upsert on email). */
  .post('/', validate('json', z.object({ entries: z.array(entry).min(1).max(500) })), async (c) => {
    const { entries } = c.req.valid('json')
    const rows = entries.map((e) => ({ ...e, added_by: c.var.userId }))
    const data = unwrap(await supabaseAdmin.from('roster').upsert(rows, { onConflict: 'email' }).select())
    for (const { email, full_name, class_id, role, is_admin } of entries) {
      await syncProfile(email, { full_name, class_id, role, is_admin })
    }
    return c.json(data, 201)
  })

  .patch('/:email', validate('param', emailParam), validate('json', update), async (c) => {
    const { email } = c.req.valid('param')
    const fields = c.req.valid('json')
    const data = unwrapFound(
      await supabaseAdmin.from('roster').update(fields).eq('email', email).select().maybeSingle(),
      'Roster entry not found',
    )
    await syncProfile(email, fields)
    return c.json(data)
  })

  /** Remove from the roster and deactivate the member's profile (bookings/history are kept). */
  .delete('/:email', validate('param', emailParam), async (c) => {
    const { email } = c.req.valid('param')
    if (email.toLowerCase() === c.var.profile.email.toLowerCase()) {
      return c.json({ error: { code: 'bad_request', message: 'You cannot remove yourself' } }, 400)
    }
    unwrapFound(
      await supabaseAdmin.from('roster').delete().eq('email', email).select('email').maybeSingle(),
      'Roster entry not found',
    )
    await syncProfile(email, { active: false })
    return c.body(null, 204)
  })
