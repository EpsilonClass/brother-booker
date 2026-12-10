import { Hono } from 'hono';
import { z } from 'zod';
import { getBooking, respondToBooking } from '../lib/bookings.js';
import { ApiError, dbError } from '../lib/errors.js';
import { parseRange } from '../lib/range.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { hashToken } from '../lib/tokens.js';
import { validate } from '../lib/validation.js';
const tokenParam = z.object({ token: z.string().min(20).max(200) });
const gone = () => new ApiError(410, 'This link has expired or was already used', 'token_invalid');
async function findToken(token) {
    const { data, error } = await supabaseAdmin
        .from('action_tokens')
        .select('booking_id, action, expires_at, used_at')
        .eq('token_hash', hashToken(token))
        .maybeSingle();
    if (error)
        throw dbError(error);
    if (!data || data.used_at || new Date(data.expires_at) <= new Date())
        throw gone();
    return data;
}
/**
 * Public (unauthenticated) endpoints behind the confirm/decline links in emails.
 * GET only previews — it must never mutate, since mail scanners prefetch links.
 * The client's `/actions/:token` page shows the preview and POSTs to perform it.
 */
export const actions = new Hono()
    .get('/:token', validate('param', tokenParam), async (c) => {
    const t = await findToken(c.req.valid('param').token);
    const booking = await getBooking(t.booking_id);
    const { data: pledge } = await supabaseAdmin
        .from('profiles')
        .select('full_name')
        .eq('id', booking.pledge_id)
        .maybeSingle();
    return c.json({
        action: t.action,
        expires_at: t.expires_at,
        booking: {
            id: booking.id,
            status: booking.status,
            slot: parseRange(booking.slot),
            location: booking.location,
            pledge_name: pledge?.full_name ?? null,
        },
    });
})
    .post('/:token', validate('param', tokenParam), async (c) => {
    const token = c.req.valid('param').token;
    const t = await findToken(token);
    // Claim the token atomically so it can only be used once.
    const { data: claimed, error } = await supabaseAdmin
        .from('action_tokens')
        .update({ used_at: new Date().toISOString() })
        .eq('token_hash', hashToken(token))
        .is('used_at', null)
        .select('booking_id')
        .maybeSingle();
    if (error)
        throw dbError(error);
    if (!claimed)
        throw gone();
    const booking = await getBooking(t.booking_id);
    const updated = await respondToBooking(booking.id, booking.brother_id, t.action);
    return c.json({ booking_id: updated.id, status: updated.status });
});
