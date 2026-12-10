import { Hono } from 'hono';
import { z } from 'zod';
import { badRequest, forbidden, unwrap, unwrapFound } from '../lib/errors.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { idParam, validate } from '../lib/validation.js';
import { requireAdmin } from '../middleware/auth.js';
const role = z.enum(['pledge', 'brother']);
const listQuery = z.object({
    role: role.optional(),
    class_id: z.coerce.number().int().optional(),
    q: z.string().optional(),
    /** Admins only: include deactivated members. */
    include_inactive: z.stringbool().optional(),
});
const selfUpdate = z
    .object({
    bio: z.string().max(500), // matches profiles_bio_length in the database
    /** Storage object path; must live under the caller's own folder, e.g. `<uid>/avatar.png`. */
    avatar_path: z.string().max(500).nullable(),
})
    .partial();
const adminUpdate = z
    .object({
    full_name: z.string().trim().min(1).max(200),
    class_id: z.number().int(),
    role,
    is_admin: z.boolean(),
    active: z.boolean(),
})
    .partial();
export const profiles = new Hono()
    .get('/me', (c) => c.json(c.var.profile))
    /** Members can only edit their bio and avatar; identity fields come from the roster. */
    .patch('/me', validate('json', selfUpdate), async (c) => {
    const body = c.req.valid('json');
    if (body.avatar_path && !body.avatar_path.startsWith(`${c.var.userId}/`)) {
        throw badRequest('avatar_path must be inside your own folder');
    }
    // Only bio and avatar_path: members have update permission on just those columns
    // (plus full_name), so also sending updated_at gets the whole save rejected with 42501.
    const data = unwrap(await c.var.db
        .from('profiles')
        .update(body)
        .eq('id', c.var.userId)
        .select()
        .single());
    return c.json(data);
})
    .get('/', validate('query', listQuery), async (c) => {
    const { role, class_id, q, include_inactive } = c.req.valid('query');
    if (include_inactive && !c.var.profile.is_admin)
        throw forbidden('Admins only');
    // RLS hides inactive profiles, so admins need the service client to see them.
    const client = include_inactive ? supabaseAdmin : c.var.db;
    let query = client
        .from('profiles')
        .select('id, email, full_name, class_id, role, is_admin, active, bio, avatar_path')
        .order('full_name');
    if (!include_inactive)
        query = query.eq('active', true);
    if (role)
        query = query.eq('role', role);
    if (class_id !== undefined)
        query = query.eq('class_id', class_id);
    if (q)
        query = query.ilike('full_name', `%${q.replace(/[%_]/g, '')}%`);
    return c.json(unwrap(await query));
})
    .get('/:id', validate('param', idParam), async (c) => {
    const client = c.var.profile.is_admin ? supabaseAdmin : c.var.db;
    const data = unwrapFound(await client.from('profiles').select('*').eq('id', c.req.valid('param').id).maybeSingle(), 'Member not found');
    return c.json(data);
})
    /**
     * Interview progress for a pledge: every active brother and where this pledge
     * stands with them. Visible to the pledge themself and admins.
     */
    .get('/:id/progress', validate('param', idParam), async (c) => {
    const { id } = c.req.valid('param');
    if (id !== c.var.userId && !c.var.profile.is_admin)
        throw forbidden();
    const pledge = unwrapFound(await supabaseAdmin.from('profiles').select('id, role').eq('id', id).maybeSingle(), 'Member not found');
    if (pledge.role !== 'pledge')
        throw badRequest('Progress is only tracked for pledges');
    const [brothers, bookings, exemptions] = await Promise.all([
        supabaseAdmin
            .from('profiles')
            .select('id, full_name, avatar_path, class_id')
            .eq('role', 'brother')
            .eq('active', true)
            .order('full_name')
            .then(unwrap),
        supabaseAdmin
            .from('bookings')
            .select('id, brother_id, status, slot')
            .eq('pledge_id', id)
            .in('status', ['pending', 'confirmed', 'completed'])
            .then(unwrap),
        supabaseAdmin.from('interview_exemptions').select('brother_id, reason').eq('pledge_id', id).then(unwrap),
    ]);
    const rank = { completed: 3, confirmed: 2, pending: 1 };
    const items = brothers.map((b) => {
        const exemption = exemptions.find((e) => e.brother_id === b.id);
        const best = bookings
            .filter((k) => k.brother_id === b.id)
            .sort((x, y) => (rank[y.status] ?? 0) - (rank[x.status] ?? 0))[0];
        const status = best?.status === 'completed' ? 'completed' : exemption ? 'exempt' : (best?.status ?? 'not_started');
        return { brother: b, status, booking_id: best?.id ?? null, exemption_reason: exemption?.reason ?? null };
    });
    const done = items.filter((i) => i.status === 'completed' || i.status === 'exempt').length;
    return c.json({ total: items.length, done, remaining: items.length - done, items });
})
    .patch('/:id', requireAdmin, validate('param', idParam), validate('json', adminUpdate), async (c) => {
    const { id } = c.req.valid('param');
    if (id === c.var.userId && (c.req.valid('json').is_admin === false || c.req.valid('json').active === false)) {
        throw badRequest('You cannot remove your own admin access or deactivate yourself');
    }
    const data = unwrapFound(await supabaseAdmin
        .from('profiles')
        .update({ ...c.req.valid('json'), updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .maybeSingle(), 'Member not found');
    return c.json(data);
});
