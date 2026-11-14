import type { Profile } from '../../src/middleware/auth.js'
import { admin } from './supabase.js'

export const ids = {
  pledge: '11111111-1111-4111-8111-111111111111',
  brother: '22222222-2222-4222-8222-222222222222',
  admin: '33333333-3333-4333-8333-333333333333',
  other: '44444444-4444-4444-8444-444444444444',
  booking: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  booking2: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  conversation: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  block: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
}

export function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: ids.pledge,
    email: 'pledge@example.com',
    full_name: 'Pat Pledge',
    class_id: 1,
    role: 'pledge',
    is_admin: false,
    active: true,
    bio: '',
    avatar_path: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

export const pledgeProfile = () => makeProfile()
export const brotherProfile = () =>
  makeProfile({ id: ids.brother, email: 'brother@example.com', full_name: 'Bob Brother', role: 'brother' })
export const adminProfile = () =>
  makeProfile({ id: ids.admin, email: 'admin@example.com', full_name: 'Ada Admin', role: 'brother', is_admin: true })

/** ISO timestamp `h` hours from now (negative for the past). */
export const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000).toISOString()

/** A PostgREST-style tstzrange string. */
export const pgRange = (start: string, end: string) => `["${start}","${end}")`

export function makeBooking(overrides: Record<string, unknown> = {}) {
  return {
    id: ids.booking,
    pledge_id: ids.pledge,
    brother_id: ids.brother,
    slot: pgRange(hoursFromNow(24), hoursFromNow(25)),
    location: 'Library',
    status: 'pending',
    rescheduled_from: null,
    ...overrides,
  }
}

/**
 * Make `requireAuth` accept the next request as `profile`.
 * Must be called BEFORE queuing any other `profiles` responses on `admin`,
 * since the middleware's profile lookup is the first `profiles` query of the request.
 */
export function loginAs(profile: Profile, token = 'user-token') {
  admin.auth.getUser.mockResolvedValueOnce({ data: { user: { id: profile.id } }, error: null })
  admin.on('profiles', { data: profile })
  return { Authorization: `Bearer ${token}` }
}
