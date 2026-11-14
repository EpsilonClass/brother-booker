import { Hono } from 'hono'
import { z } from 'zod'
import { badRequest, unwrap, unwrapFound } from '../lib/errors.js'
import { supabaseAdmin } from '../lib/supabase.js'
import { uuid, validate } from '../lib/validation.js'
import { requireAdmin, type AuthEnv } from '../middleware/auth.js'

const pairParam = z.object({ pledge_id: uuid, brother_id: uuid })

/** Pledge/brother pairs that don't need an interview (e.g. they're related, or already know each other). */
export const exemptions = new Hono<AuthEnv>()
  /** RLS limits non-admins to exemptions they're part of. */
  .get('/', validate('query', z.object({ pledge_id: uuid.optional(), brother_id: uuid.optional() })), async (c) => {
    const { pledge_id, brother_id } = c.req.valid('query')
    let q = c.var.db.from('interview_exemptions').select('*').order('created_at', { ascending: false })
    if (pledge_id) q = q.eq('pledge_id', pledge_id)
    if (brother_id) q = q.eq('brother_id', brother_id)
    return c.json(unwrap(await q))
  })

  .post(
    '/',
    requireAdmin,
    validate('json', pairParam.extend({ reason: z.string().trim().min(1).max(500) })),
    async (c) => {
      const body = c.req.valid('json')
      const people = unwrap(
        await supabaseAdmin.from('profiles').select('id, role').in('id', [body.pledge_id, body.brother_id]),
      )
      const role = (id: string) => people.find((p) => p.id === id)?.role
      if (role(body.pledge_id) !== 'pledge') throw badRequest('pledge_id must be a pledge')
      if (role(body.brother_id) !== 'brother') throw badRequest('brother_id must be a brother')

      const row = unwrap(
        await supabaseAdmin
          .from('interview_exemptions')
          .insert({ ...body, created_by: c.var.userId })
          .select()
          .single(),
      )
      return c.json(row, 201)
    },
  )

  .delete('/:pledge_id/:brother_id', requireAdmin, validate('param', pairParam), async (c) => {
    const { pledge_id, brother_id } = c.req.valid('param')
    unwrapFound(
      await supabaseAdmin
        .from('interview_exemptions')
        .delete()
        .eq('pledge_id', pledge_id)
        .eq('brother_id', brother_id)
        .select('pledge_id')
        .maybeSingle(),
      'Exemption not found',
    )
    return c.body(null, 204)
  })
