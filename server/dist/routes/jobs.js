import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { recordEvent } from '../lib/bookings.js';
import { unauthorized, unwrap } from '../lib/errors.js';
import { revokeActionTokens } from '../lib/notify.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { env } from '../config/env.js';
const requireCronSecret = createMiddleware(async (c, next) => {
    if (!env.CRON_SECRET || c.req.header('Authorization') !== `Bearer ${env.CRON_SECRET}`)
        throw unauthorized();
    await next();
});
/**
 * Endpoints meant to be hit by a scheduler. Vercel Cron (vercel.json) sends GET with
 * `Authorization: Bearer $CRON_SECRET`; other schedulers can POST.
 */
export const jobs = new Hono()
    .use(requireCronSecret)
    /** Expire pending requests whose start time has passed without a response. */
    .on(['GET', 'POST'], '/expire-pending', async (c) => {
    const now = new Date().toISOString();
    const expired = unwrap(await supabaseAdmin
        .from('bookings')
        .update({ status: 'expired', updated_at: now })
        .eq('status', 'pending')
        .overlaps('slot', `(,${now}]`) // i.e. lower(slot) <= now
        .select('id'));
    for (const { id } of expired) {
        await recordEvent(id, 'expired');
        await revokeActionTokens(id);
    }
    return c.json({ expired: expired.length });
});
