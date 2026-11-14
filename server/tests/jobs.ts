import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ids } from './helpers/fixtures.js'
import { call } from './helpers/request.js'
import { admin, resetSupabase } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)
vi.mock('../src/lib/notify.js', () => ({ notifyBooking: vi.fn(), revokeActionTokens: vi.fn() }))

const { revokeActionTokens } = await import('../src/lib/notify.js')

const auth = { Authorization: 'Bearer test-cron-secret' }

beforeEach(() => {
  resetSupabase()
  vi.mocked(revokeActionTokens).mockReset()
})

describe('POST /api/jobs/expire-pending', () => {
  it.each([
    ['no header', {}],
    ['wrong secret', { Authorization: 'Bearer nope' }],
    ['non-bearer', { Authorization: 'test-cron-secret' }],
  ])('401s with %s', async (_label, headers) => {
    const res = await call('/jobs/expire-pending', { method: 'POST', headers })
    expect(res.status).toBe(401)
    expect(admin.queriesFor('bookings')).toHaveLength(0)
  })

  it('does not use member auth', async () => {
    admin.on('bookings', { data: [] })
    await call('/jobs/expire-pending', { method: 'POST', headers: auth })
    expect(admin.auth.getUser).not.toHaveBeenCalled()
  })

  it('expires pending bookings whose start has passed, recording events and revoking tokens', async () => {
    admin.on('bookings', { data: [{ id: ids.booking }, { id: ids.booking2 }] })

    const res = await call('/jobs/expire-pending', { method: 'POST', headers: auth })

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ expired: 2 })
    const [q] = admin.queriesFor('bookings')
    expect(q.ops).toContainEqual(['update', [{ status: 'expired', updated_at: expect.any(String) }]])
    expect(q.ops).toContainEqual(['eq', ['status', 'pending']])
    expect(q.ops.find(([m]) => m === 'overlaps')?.[1]).toEqual(['slot', expect.stringMatching(/^\(,.+\]$/)])
    expect(admin.op('booking_events', 'insert')).toEqual([
      { booking_id: ids.booking, status: 'expired' },
      { booking_id: ids.booking2, status: 'expired' },
    ])
    expect(revokeActionTokens).toHaveBeenCalledTimes(2)
    expect(revokeActionTokens).toHaveBeenCalledWith(ids.booking)
    expect(revokeActionTokens).toHaveBeenCalledWith(ids.booking2)
  })

  it('returns 0 when nothing is due', async () => {
    admin.on('bookings', { data: [] })
    const res = await call('/jobs/expire-pending', { method: 'POST', headers: auth })
    expect(res.body).toEqual({ expired: 0 })
    expect(admin.queriesFor('booking_events')).toHaveLength(0)
  })
})

describe('jobs without CRON_SECRET configured', () => {
  it('rejects every request', async () => {
    vi.resetModules()
    vi.stubEnv('CRON_SECRET', '')
    const { app } = await import('../src/app.js')
    const res = await app.request('/api/jobs/expire-pending', { method: 'POST', headers: { Authorization: 'Bearer ' } })
    expect(res.status).toBe(401)
  })
})
