import { conflict, dbError, forbidden, notFound } from './errors.js';
import { notifyBooking, revokeActionTokens } from './notify.js';
import { parseRange, toRange } from './range.js';
import { supabaseAdmin } from './supabase.js';
/** Statuses that hold a time slot / count as an open booking between a pledge and brother. */
export const ACTIVE_STATUSES = ['pending', 'confirmed'];
export async function getBooking(id) {
    const { data, error } = await supabaseAdmin.from('bookings').select('*').eq('id', id).maybeSingle();
    if (error)
        throw dbError(error);
    if (!data)
        throw notFound('Booking not found');
    return data;
}
/** Append to booking_events (the audit trail / outbox). */
export async function recordEvent(bookingId, status) {
    const { error } = await supabaseAdmin.from('booking_events').insert({ booking_id: bookingId, status });
    if (error)
        console.error('Failed to record booking event', error);
}
/**
 * Atomically move a booking between statuses. The `status IN (from)` guard means
 * two concurrent requests can't both succeed (e.g. confirm + cancel).
 */
export async function transition(bookingId, from, to, opts) {
    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin
        .from('bookings')
        .update({ status: to, updated_at: now, ...opts.extra })
        .eq('id', bookingId)
        .in('status', from)
        .select('*')
        .maybeSingle();
    if (error)
        throw dbError(error);
    if (!data)
        throw conflict(`Booking can only be ${to} from status: ${from.join(', ')}`);
    await recordEvent(bookingId, to);
    if (to !== 'pending')
        await revokeActionTokens(bookingId);
    if (opts.email)
        await notifyBooking(opts.email, data, opts.actorId);
    return data;
}
/** Brother accepts or declines a pending request. Shared by the in-app route and emailed links. */
export async function respondToBooking(bookingId, brotherId, response) {
    const booking = await getBooking(bookingId);
    if (booking.brother_id !== brotherId)
        throw forbidden('Only the requested brother can respond');
    if (response === 'confirm') {
        const slot = parseRange(booking.slot);
        if (slot && new Date(slot.start) <= new Date())
            throw conflict('This interview time has already passed');
    }
    return transition(bookingId, ['pending'], response === 'confirm' ? 'confirmed' : 'declined', {
        actorId: brotherId,
        email: response === 'confirm' ? 'booking_confirmed' : 'booking_declined',
        extra: { responded_at: new Date().toISOString() },
    });
}
/** Throw 409 if either participant already has an active booking overlapping the slot. */
export async function assertNoOverlap(slot, participantIds, ignoreBookingId) {
    const ids = participantIds.join(',');
    let q = supabaseAdmin
        .from('bookings')
        .select('id')
        .in('status', ACTIVE_STATUSES)
        .or(`pledge_id.in.(${ids}),brother_id.in.(${ids})`)
        .overlaps('slot', toRange(slot.start, slot.end))
        .limit(1);
    if (ignoreBookingId)
        q = q.neq('id', ignoreBookingId);
    const { data, error } = await q;
    if (error)
        throw dbError(error);
    if (data.length)
        throw conflict('That time overlaps another interview');
}
/** Throw 409 unless the slot falls entirely inside one of the brother's availability blocks. */
export async function assertWithinAvailability(brotherId, slot) {
    const { data, error } = await supabaseAdmin
        .from('availability_blocks')
        .select('id')
        .eq('user_id', brotherId)
        .contains('period', toRange(slot.start, slot.end))
        .limit(1);
    if (error)
        throw dbError(error);
    if (!data.length)
        throw conflict('That time is outside the brother’s availability');
}
