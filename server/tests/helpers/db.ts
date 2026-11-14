import { createHmac, randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { toRange } from '../../src/lib/range.js'

const url = process.env.SUPABASE_URL!
const jwtSecret = process.env.SUPABASE_JWT_SECRET!

/** Service-role client for test setup and for checking rows directly. Bypasses RLS. */
export const service = createClient(url, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

/** Throw on a Supabase error so setup failures are loud. */
export async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(`Supabase setup query failed: ${JSON.stringify(error)}`)
  return data
}

const b64url = (v: object | Buffer) => (Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v))).toString('base64url')

/**
 * Sign an access token for a user with the local JWT secret.
 * This skips the custom-access-token hook (covered by supabase/tests/database) and the
 * local rate limit on OTP verifications, which a per-test sign-in would hit quickly.
 */
export function mintToken(userId: string, email: string, secret = jwtSecret) {
  const now = Math.floor(Date.now() / 1000)
  const header = b64url({ alg: 'HS256', typ: 'JWT' })
  const payload = b64url({
    iss: `${url}/auth/v1`,
    sub: userId,
    aud: 'authenticated',
    role: 'authenticated',
    email,
    iat: now,
    exp: now + 3600,
    is_anonymous: false,
  })
  const sig = b64url(createHmac('sha256', secret).update(`${header}.${payload}`).digest())
  return `${header}.${payload}.${sig}`
}

export interface Member {
  id: string
  email: string
  full_name: string
  class_id: number
  token: string
  headers: { Authorization: string }
}

const classIds = new Map<string, number>()
export async function classId(name = 'Epsilon') {
  if (!classIds.has(name)) {
    const row = await must(service.from('pledge_classes').select('id').eq('name', name).single())
    classIds.set(name, (row as { id: number }).id)
  }
  return classIds.get(name)!
}

export const tag = () => randomUUID().slice(0, 8)

/**
 * Create a real member the way production does: roster row first, then an auth user
 * (which fires the sign-in hook and the handle_new_user trigger to build the profile).
 */
export async function createMember(
  opts: { role?: 'pledge' | 'brother'; admin?: boolean; active?: boolean; className?: string } = {},
): Promise<Member> {
  const role = opts.role ?? 'pledge'
  const t = tag()
  const email = `${role}-${t}@northeastern.edu`
  const full_name = `Test ${role} ${t}`
  const class_id = await classId(opts.className ?? (role === 'pledge' ? 'Epsilon' : 'Delta'))

  await must(service.from('roster').insert({ email, full_name, class_id, role, is_admin: opts.admin ?? false }))
  const { data, error } = await service.auth.admin.createUser({ email, email_confirm: true })
  if (error || !data.user) throw new Error(`createUser failed for ${email}: ${error?.message}`)
  if (opts.active === false) {
    await must(service.from('profiles').update({ active: false }).eq('id', data.user.id))
  }

  const token = mintToken(data.user.id, email)
  return { id: data.user.id, email, full_name, class_id, token, headers: { Authorization: `Bearer ${token}` } }
}

/** A slot `dayOffset` days from now (UTC, on the hour), lasting `hours`. */
export function slot(dayOffset: number, startHour: number, hours = 1) {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  const start = new Date(d.getTime() + dayOffset * 86400_000 + startHour * 3600_000)
  const end = new Date(start.getTime() + hours * 3600_000)
  return { start: start.toISOString(), end: end.toISOString() }
}

export async function addAvailability(userId: string, s: { start: string; end: string }) {
  return must(
    service.from('availability_blocks').insert({ user_id: userId, period: toRange(s.start, s.end) }).select().single(),
  ) as Promise<{ id: string }>
}

/** Insert a booking directly (e.g. one in the past, which the API won't create). */
export async function insertBooking(
  pledgeId: string,
  brotherId: string,
  s: { start: string; end: string },
  status = 'pending',
) {
  return must(
    service
      .from('bookings')
      .insert({ pledge_id: pledgeId, brother_id: brotherId, slot: toRange(s.start, s.end), location: 'Library', status })
      .select()
      .single(),
  ) as Promise<{ id: string; status: string }>
}

/** A random UUID that matches no row. */
export const missingId = () => randomUUID()

/** Store an action token directly (as an emailed link would) and return the raw token. */
export async function insertActionToken(
  bookingId: string,
  action: string,
  opts: { expiresInHours?: number; used?: boolean } = {},
) {
  const { generateToken } = await import('../../src/lib/tokens.js')
  const { token, hash } = generateToken()
  await must(
    service.from('action_tokens').insert({
      token_hash: hash,
      booking_id: bookingId,
      action,
      expires_at: new Date(Date.now() + (opts.expiresInHours ?? 24) * 3600_000).toISOString(),
      used_at: opts.used ? new Date().toISOString() : null,
    }),
  )
  return token
}

/** Everything sendMail printed while mail is disabled (setup.ts spies on console.info). */
export async function printedMail() {
  const { vi } = await import('vitest')
  return vi.mocked(console.info).mock.calls.map((c) => String(c[0]))
}
