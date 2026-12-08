import { createMiddleware } from 'hono/factory';
import { forbidden, unauthorized } from '../lib/errors.js';
import { supabaseAdmin, supabaseForUser } from '../lib/supabase.js';
/** Verifies the Supabase access token and loads the caller's profile. Rejects inactive members. */
export const requireAuth = createMiddleware(async (c, next) => {
    const header = c.req.header('Authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token)
        throw unauthorized();
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data.user)
        throw unauthorized('Invalid or expired session');
    const { data: profile } = await supabaseAdmin.from('profiles').select('*').eq('id', data.user.id).maybeSingle();
    if (!profile)
        throw forbidden('No member profile for this account');
    if (!profile.active)
        throw forbidden('Your membership is not active');
    c.set('userId', data.user.id);
    c.set('profile', profile);
    c.set('db', supabaseForUser(token));
    await next();
});
export const requireAdmin = createMiddleware(async (c, next) => {
    if (!c.get('profile').is_admin)
        throw forbidden('Admins only');
    await next();
});
export const requireRole = (role) => createMiddleware(async (c, next) => {
    if (c.get('profile').role !== role)
        throw forbidden(`Only ${role}s can do this`);
    await next();
});
