import { Hono } from 'hono';
import { z } from 'zod';
import { ACTIVE_STATUSES, assertNoOverlap, assertWithinAvailability, getBooking, recordEvent, respondToBooking, transition, } from '../lib/bookings.js';
import { badRequest, conflict, dbError, forbidden, unwrap, unwrapFound, unwrapMaybe } from '../lib/errors.js';
import { notifyBooking } from '../lib/notify.js';
import { parseRange, toRange, withRange } from '../lib/range.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { idParam, isoDateTime, timeRange, uuid, validate } from '../lib/validation.js';
import { requireRole } from '../middleware/auth.js';
const statuses = z.enum(['pending', 'confirmed', 'declined', 'cancelled', 'expired', 'completed']);
const listQuery = z.object({
    status: z
        .string()
        .transform((s) => s.split(','))
        .pipe(z.array(statuses))
        .optional(),
    from: isoDateTime.optional(),
    to: isoDateTime.optional(),
    /** Admins only: every booking, not just ones you're in. */
    all: z.stringbool().optional(),
    pledge_id: uuid.optional(),
    brother_id: uuid.optional(),
});
const createBody = z.object({
    brother_id: uuid,
    start: isoDateTime,
    end: isoDateTime,
    location: z.string().trim().min(1).max(200),
});
const rescheduleBody = z.object({
    start: isoDateTime,
    end: isoDateTime,
    location: z.string().trim().min(1).max(200).optional(),
});
const MAX_DURATION_MS = 4 * 3600_000;
function assertSlot({ start, end }) {
    const s = new Date(start);
    const e = new Date(end);
    if (s >= e)
        throw badRequest('start must be before end');
    if (e.getTime() - s.getTime() > MAX_DURATION_MS)
        throw badRequest('Interviews can be at most 4 hours');
    if (s <= new Date())
        throw badRequest('Interview must start in the future');
}
/** Attach `{ pledge, brother }` summaries to booking rows and parse the slot range. */
async function present(rows) {
    const ids = [...new Set(rows.flatMap((r) => [r.pledge_id, r.brother_id]))];
    const people = ids.length
        ? unwrap(await supabaseAdmin.from('profiles').select('id, full_name, avatar_path, class_id').in('id', ids))
        : [];
    const byId = new Map(people.map((p) => [p.id, p]));
    return rows.map((r) => ({
        ...withRange(r, 'slot'),
        pledge: byId.get(r.pledge_id) ?? null,
        brother: byId.get(r.brother_id) ?? null,
    }));
}
function isParticipant(b, p) {
    return b.pledge_id === p.id || b.brother_id === p.id;
}
export const bookings = new Hono()
    .get('/', validate('query', listQuery), async (c) => {
    const { status, from, to, all, pledge_id, brother_id } = c.req.valid('query');
    const me = c.var.profile;
    if (all && !me.is_admin)
        throw forbidden('Admins only');
    let q = c.var.db.from('bookings').select('*').order('slot', { ascending: true });
    if (!all)
        q = q.or(`pledge_id.eq.${me.id},brother_id.eq.${me.id}`);
    if (status)
        q = q.in('status', status);
    if (pledge_id)
        q = q.eq('pledge_id', pledge_id);
    if (brother_id)
        q = q.eq('brother_id', brother_id);
    if (from || to) {
        q = q.overlaps('slot', toRange(from ?? '1970-01-01T00:00:00Z', to ?? '9999-12-31T00:00:00Z'));
    }
    return c.json(await present(unwrap(await q)));
})
    .get('/:id', validate('param', idParam), async (c) => {
    const row = unwrapFound(await c.var.db.from('bookings').select('*').eq('id', c.req.valid('param').id).maybeSingle(), 'Booking not found');
    const [booking] = await present([row]);
    return c.json(booking);
})
    /** Status history for a booking. */
    .get('/:id/events', validate('param', idParam), async (c) => {
    const { id } = c.req.valid('param');
    // Access check via RLS first; booking_events itself has no member-facing policy.
    unwrapFound(await c.var.db.from('bookings').select('id').eq('id', id).maybeSingle(), 'Booking not found');
    const events = unwrap(await supabaseAdmin
        .from('booking_events')
        .select('id, status, created_at')
        .eq('booking_id', id)
        .order('created_at'));
    return c.json(events);
})
    /** Pledge requests an interview with a brother during one of the brother's availability blocks. */
    .post('/', requireRole('pledge'), validate('json', createBody), async (c) => {
    const body = c.req.valid('json');
    const pledgeId = c.var.userId;
    assertSlot(body);
    const brother = unwrapFound(await supabaseAdmin.from('profiles').select('id, role, active').eq('id', body.brother_id).maybeSingle(), 'Brother not found');
    if (brother.role !== 'brother' || !brother.active)
        throw badRequest('You can only book active brothers');
    const [exempt, existing] = await Promise.all([
        supabaseAdmin
            .from('interview_exemptions')
            .select('pledge_id')
            .eq('pledge_id', pledgeId)
            .eq('brother_id', body.brother_id)
            .maybeSingle()
            .then(unwrapMaybe),
        supabaseAdmin
            .from('bookings')
            .select('id, status')
            .eq('pledge_id', pledgeId)
            .eq('brother_id', body.brother_id)
            .in('status', [...ACTIVE_STATUSES, 'completed'])
            .limit(1)
            .then(unwrap),
    ]);
    if (exempt)
        throw conflict('You are exempt from interviewing this brother');
    if (existing.length) {
        throw conflict(existing[0].status === 'completed'
            ? 'You have already interviewed this brother'
            : 'You already have an open booking with this brother — reschedule it instead');
    }
    await assertWithinAvailability(body.brother_id, body);
    await assertNoOverlap(body, [pledgeId, body.brother_id]);
    const booking = unwrap(await supabaseAdmin
        .from('bookings')
        .insert({
        pledge_id: pledgeId,
        brother_id: body.brother_id,
        slot: toRange(body.start, body.end),
        location: body.location,
        status: 'pending',
    })
        .select()
        .single());
    await recordEvent(booking.id, 'pending');
    await notifyBooking('booking_requested', booking, pledgeId);
    const [presented] = await present([booking]);
    return c.json(presented, 201);
})
    .post('/:id/confirm', validate('param', idParam), async (c) => {
    const b = await respondToBooking(c.req.valid('param').id, c.var.userId, 'confirm');
    return c.json((await present([b]))[0]);
})
    .post('/:id/decline', validate('param', idParam), async (c) => {
    const b = await respondToBooking(c.req.valid('param').id, c.var.userId, 'decline');
    return c.json((await present([b]))[0]);
})
    /** Either participant (or an admin) cancels an open booking. */
    .post('/:id/cancel', validate('param', idParam), async (c) => {
    const { id } = c.req.valid('param');
    const booking = await getBooking(id);
    if (!isParticipant(booking, c.var.profile) && !c.var.profile.is_admin)
        throw forbidden();
    const b = await transition(id, ACTIVE_STATUSES, 'cancelled', { actorId: c.var.userId, email: 'booking_cancelled' });
    return c.json((await present([b]))[0]);
})
    /** Brother (or admin) marks a confirmed interview as done once it has started. */
    .post('/:id/complete', validate('param', idParam), async (c) => {
    const { id } = c.req.valid('param');
    const booking = await getBooking(id);
    if (booking.brother_id !== c.var.userId && !c.var.profile.is_admin) {
        throw forbidden('Only the brother or an admin can mark an interview complete');
    }
    const slot = parseRange(booking.slot);
    if (slot && new Date(slot.start) > new Date())
        throw conflict('This interview hasn’t started yet');
    const b = await transition(id, ['confirmed'], 'completed', { actorId: c.var.userId });
    return c.json((await present([b]))[0]);
})
    /**
     * Move an open booking to a new time. The old booking is cancelled and a new
     * one is created with `rescheduled_from` pointing at it.
     * - Pledge reschedules → new booking is `pending` and must fit the brother's availability.
     * - Brother reschedules → new booking is `confirmed` (the brother picked the time).
     */
    .post('/:id/reschedule', validate('param', idParam), validate('json', rescheduleBody), async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const old = await getBooking(id);
    const me = c.var.userId;
    if (!isParticipant(old, c.var.profile))
        throw forbidden();
    if (!ACTIVE_STATUSES.includes(old.status))
        throw conflict(`Cannot reschedule a ${old.status} booking`);
    assertSlot(body);
    const byBrother = me === old.brother_id;
    if (!byBrother)
        await assertWithinAvailability(old.brother_id, body);
    await assertNoOverlap(body, [old.pledge_id, old.brother_id], old.id);
    // Cancel first (guarded on status) so concurrent reschedules can't both win.
    await transition(id, ACTIVE_STATUSES, 'cancelled', { actorId: me });
    const status = byBrother ? 'confirmed' : 'pending';
    const created = await supabaseAdmin
        .from('bookings')
        .insert({
        pledge_id: old.pledge_id,
        brother_id: old.brother_id,
        slot: toRange(body.start, body.end),
        location: body.location ?? old.location,
        status,
        rescheduled_from: old.id,
        responded_at: byBrother ? new Date().toISOString() : null,
    })
        .select()
        .single();
    if (created.error) {
        // Roll the original booking back so the user isn't left with nothing.
        await supabaseAdmin.from('bookings').update({ status: old.status }).eq('id', old.id);
        await recordEvent(old.id, old.status);
        throw dbError(created.error);
    }
    await recordEvent(created.data.id, status);
    await notifyBooking('booking_rescheduled', created.data, me);
    return c.json((await present([created.data]))[0], 201);
});
