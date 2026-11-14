import { Hono } from 'hono'
import { z } from 'zod'
import { unwrap, unwrapFound } from '../lib/errors.js'
import { supabaseAdmin } from '../lib/supabase.js'
import { validate } from '../lib/validation.js'
import { requireAdmin, type AuthEnv } from '../middleware/auth.js'

const classBody = z.object({
  name: z.string().trim().min(1).max(100),
  seq: z.number().int().min(0).max(32767),
})
const idParam = z.object({ id: z.coerce.number().int() })

export const classes = new Hono<AuthEnv>()
  /** List pledge classes, oldest first. */
  .get('/', async (c) => {
    const data = unwrap(await c.var.db.from('pledge_classes').select('*').order('seq'))
    return c.json(data)
  })

  .post('/', requireAdmin, validate('json', classBody), async (c) => {
    const data = unwrap(await supabaseAdmin.from('pledge_classes').insert(c.req.valid('json')).select().single())
    return c.json(data, 201)
  })

  .patch('/:id', requireAdmin, validate('param', idParam), validate('json', classBody.partial()), async (c) => {
    const data = unwrapFound(
      await supabaseAdmin
        .from('pledge_classes')
        .update(c.req.valid('json'))
        .eq('id', c.req.valid('param').id)
        .select()
        .maybeSingle(),
    )
    return c.json(data)
  })

  /** Fails with 400 if members still reference the class. */
  .delete('/:id', requireAdmin, validate('param', idParam), async (c) => {
    unwrapFound(
      await supabaseAdmin.from('pledge_classes').delete().eq('id', c.req.valid('param').id).select('id').maybeSingle(),
    )
    return c.body(null, 204)
  })
