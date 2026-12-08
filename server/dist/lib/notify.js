import { env } from '../config/env.js';
import { sendMail } from './mailjet.js';
import { parseRange } from './range.js';
import { supabaseAdmin } from './supabase.js';
import { generateToken } from './tokens.js';
function formatSlot(slot) {
    const r = parseRange(slot);
    if (!r)
        return slot;
    const fmt = new Intl.DateTimeFormat('en-US', {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: process.env.APP_TIMEZONE ?? 'America/New_York',
    });
    return `${fmt.format(new Date(r.start))} – ${new Intl.DateTimeFormat('en-US', {
        timeStyle: 'short',
        timeZone: process.env.APP_TIMEZONE ?? 'America/New_York',
    }).format(new Date(r.end))}`;
}
/** Create single-use, hashed action tokens for emailed confirm/decline links. */
async function createActionTokens(bookingId, actions) {
    const expires_at = new Date(Date.now() + env.ACTION_TOKEN_TTL_HOURS * 3600_000).toISOString();
    const generated = actions.map((action) => ({ action, ...generateToken() }));
    const { error } = await supabaseAdmin
        .from('action_tokens')
        .insert(generated.map((g) => ({ token_hash: g.hash, booking_id: bookingId, action: g.action, expires_at })));
    if (error)
        throw error;
    return Object.fromEntries(generated.map((g) => [g.action, `${env.APP_URL}/actions/${g.token}`]));
}
/** Invalidate any outstanding action tokens for a booking (e.g. after it's confirmed in-app). */
export async function revokeActionTokens(bookingId) {
    await supabaseAdmin
        .from('action_tokens')
        .update({ used_at: new Date().toISOString() })
        .eq('booking_id', bookingId)
        .is('used_at', null);
}
/**
 * Email the relevant participant about a booking change and record it in email_log.
 * Never throws — a failed email must not fail the API request that triggered it.
 */
export async function notifyBooking(kind, booking, actorId) {
    try {
        const { data: people, error } = await supabaseAdmin
            .from('profiles')
            .select('id, email, full_name')
            .in('id', [booking.pledge_id, booking.brother_id]);
        if (error)
            throw error;
        const pledge = people.find((p) => p.id === booking.pledge_id);
        const brother = people.find((p) => p.id === booking.brother_id);
        if (!pledge || !brother)
            return;
        const when = formatSlot(booking.slot);
        const link = `${env.APP_URL}/bookings/${booking.id}`;
        let recipient = brother;
        let subject;
        let text;
        switch (kind) {
            case 'booking_rescheduled':
                if (actorId === brother.id) {
                    // Brother-initiated reschedules are auto-confirmed, so just tell the pledge.
                    recipient = pledge;
                    subject = `${brother.full_name} rescheduled your interview`;
                    text = `${brother.full_name} moved your interview.\n\nWhen: ${when}\nWhere: ${booking.location}\n\n${link}`;
                    break;
                }
            // falls through: pledge-initiated reschedule needs the brother to confirm again
            case 'booking_requested': {
                const urls = await createActionTokens(booking.id, ['confirm', 'decline']);
                const verb = kind === 'booking_requested' ? 'requested an interview' : 'rescheduled your interview';
                subject = `${pledge.full_name} ${verb}`;
                text =
                    `${pledge.full_name} ${verb}.\n\nWhen: ${when}\nWhere: ${booking.location}\n\n` +
                        `Confirm: ${urls.confirm}\nDecline: ${urls.decline}\n\nOr manage it in the app: ${link}`;
                break;
            }
            case 'booking_confirmed':
                recipient = pledge;
                subject = `${brother.full_name} confirmed your interview`;
                text = `Your interview with ${brother.full_name} is confirmed.\n\nWhen: ${when}\nWhere: ${booking.location}\n\n${link}`;
                break;
            case 'booking_declined':
                recipient = pledge;
                subject = `${brother.full_name} declined your interview request`;
                text = `${brother.full_name} declined your request for ${when}. Pick another time in the app: ${env.APP_URL}`;
                break;
            case 'booking_cancelled': {
                recipient = actorId === pledge.id ? brother : pledge;
                const actor = actorId === pledge.id ? pledge : actorId === brother.id ? brother : null;
                subject = `Interview cancelled`;
                text = `${actor ? actor.full_name : 'An admin'} cancelled the interview scheduled for ${when}.\n\n${link}`;
                break;
            }
        }
        const providerId = await sendMail({ to: { email: recipient.email, name: recipient.full_name }, subject, text });
        await supabaseAdmin
            .from('email_log')
            .insert({ booking_id: booking.id, recipient_id: recipient.id, kind, provider_id: providerId });
    }
    catch (err) {
        console.error(`Failed to send ${kind} email for booking ${booking.id}`, err);
    }
}
