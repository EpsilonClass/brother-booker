import { Hono } from 'hono'
import { z } from 'zod'
import { ACTIVE_STATUSES } from '../lib/bookings.js'
import { badRequest, notFound, unwrap, unwrapFound } from '../lib/errors.js'
import { toRange, withRange } from '../lib/range.js'
import { supabaseAdmin } from '../lib/supabase.js'
import { idParam, isoDateTime, timeRange, validate } from '../lib/validation.js'
import type { AuthEnv } from '../middleware/auth.js'

const windowQuery = z.object({ from: isoDateTime.optional(), to: isoDateTime.optional() })

/** Range literal for a query window; defaults to now → +60 days. */
function windowRange({ from, to }: z.infer<typeof windowQuery>) {
  const start = from ?? new Date().toISOString()
  const end = to ?? new Date(Date.now() + 60 * 86400_000).toISOString()
  if (new Date(start) >= new Date(end)) throw badRequest('from must be before to')
  return toRange(start, end)
}

export const availability = new Hono<AuthEnv>()
  /** The caller's own availability blocks. */
  .get('/me', validate('query', windowQuery), async (c) => {
    const rows = unwrap(
      await c.var.db
        .from('availability_blocks')
        .select('*')
        .eq('user_id', c.var.userId)
        .overlaps('period', windowRange(c.req.valid('query')))
        .order('period'),
    )
    return c.json(rows.map((r) => withRange(r, 'period')))
  })

  /**
   * Another member's availability, plus the slots already taken by their
   * pending/confirmed bookings so the client can show what's actually free.
   */
  .get('/users/:id', validate('param', idParam), validate('query', windowQuery), async (c) => {
    const { id } = c.req.valid('param')
    const window = windowRange(c.req.valid('query'))

    const member = await supabaseAdmin.from('profiles').select('id, active').eq('id', id).maybeSingle()
    if (!member.data?.active) throw notFound('Member not found')

    const [blocks, busy] = await Promise.all([
      supabaseAdmin
        .from('availability_blocks')
        .select('id, period')
        .eq('user_id', id)
        .overlaps('period', window)
        .order('period')
        .then(unwrap),
      supabaseAdmin
        .from('bookings')
        .select('slot')
        .or(`brother_id.eq.${id},pledge_id.eq.${id}`)
        .in('status', ACTIVE_STATUSES)
        .overlaps('slot', window)
        .order('slot')
        .then(unwrap),
    ])

    return c.json({
      blocks: blocks.map((b) => withRange(b, 'period')),
      busy: busy.map((b) => withRange(b, 'slot').slot),
    })
  })

  .post('/', validate('json', timeRange), async (c) => {
    const { start, end } = c.req.valid('json')
    if (new Date(end) <= new Date()) throw badRequest('Availability must be in the future')
    const row = unwrap(
      await c.var.db
        .from('availability_blocks')
        .insert({ user_id: c.var.userId, period: toRange(start, end) })
        .select()
        .single(),
    )
    return c.json(withRange(row, 'period'), 201)
  })

  .delete('/:id', validate('param', idParam), async (c) => {
    // RLS restricts this to the caller's own blocks; others look like 404.
    unwrapFound(
      await c.var.db
        .from('availability_blocks')
        .delete()
        .eq('id', c.req.valid('param').id)
        .select('id')
        .maybeSingle(),
      'Availability block not found',
    )
    return c.body(null, 204)
  })
