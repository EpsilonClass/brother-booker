import { beforeEach, describe, expect, it, vi } from 'vitest'
import { adminProfile, ids, loginAs, pledgeProfile } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)

beforeEach(resetSupabase)

describe('GET /api/admin/email-log', () => {
  it('403s for non-admins', async () => {
    const res = await call('/admin/email-log', { headers: loginAs(pledgeProfile()) })
    expect(res.status).toBe(403)
    expect(admin.queriesFor('email_log')).toHaveLength(0)
  })

  it('lists newest first with the default limit', async () => {
    const headers = loginAs(adminProfile())
    const rows = [{ id: 1, kind: 'booking_requested' }]
    admin.on('email_log', { data: rows })

    const res = await call('/admin/email-log', { headers })

    expect(res.status).toBe(200)
    expect(res.body).toEqual(rows)
    const [q] = admin.queriesFor('email_log')
    expect(q.ops).toContainEqual(['order', ['sent_at', { ascending: false }]])
    expect(q.ops).toContainEqual(['limit', [50]])
    expect(q.ops.some(([m]) => m === 'lt' || m === 'eq')).toBe(false)
  })

  it('applies limit, before, booking_id and recipient_id filters', async () => {
    const headers = loginAs(adminProfile())
    admin.on('email_log', { data: [] })
    const before = '2026-11-01T00:00:00Z'

    await call(`/admin/email-log?limit=5&before=${before}&booking_id=${ids.booking}&recipient_id=${ids.pledge}`, {
      headers,
    })

    const [q] = admin.queriesFor('email_log')
    expect(q.ops).toContainEqual(['limit', [5]])
    expect(q.ops).toContainEqual(['lt', ['sent_at', before]])
    expect(q.ops).toContainEqual(['eq', ['booking_id', ids.booking]])
    expect(q.ops).toContainEqual(['eq', ['recipient_id', ids.pledge]])
  })

  it.each(['limit=0', 'limit=500', 'booking_id=nope', 'before=yesterday'])('400s on invalid query %s', async (qs) => {
    const res = await call(`/admin/email-log?${qs}`, { headers: loginAs(adminProfile()) })
    expect(res.status).toBe(400)
  })
})
