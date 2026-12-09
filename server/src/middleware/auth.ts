import type { SupabaseClient } from '@supabase/supabase-js'
import { createMiddleware } from 'hono/factory'
import { ApiError, forbidden, unauthorized } from '../lib/errors.js'
import { env } from '../config/env.js'
import { supabaseAdmin, supabaseForUser } from '../lib/supabase.js'

export type MemberRole = 'pledge' | 'brother'

export interface Profile {
  id: string
  email: string
  full_name: string
  class_id: number
  role: MemberRole
  is_admin: boolean
  active: boolean
  bio: string
  avatar_path: string | null
  created_at: string
  updated_at: string
}

export type AuthEnv = {
  Variables: {
    userId: string
    profile: Profile
    /** Supabase client scoped to the caller (RLS enforced). */
    db: SupabaseClient
  }
}

/** The `iss` claim of a JWT, read without verifying it (verification is Supabase's job). */
function tokenIssuer(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'))
    return typeof payload.iss === 'string' ? payload.iss : null
  } catch {
    return null
  }
}

/** A server setup problem, not the member's fault: 500 so the client doesn't sign them out. */
const serverMisconfigured = (message: string) => new ApiError(500, message, 'server_misconfigured')

/** Verifies the Supabase access token and loads the caller's profile. Rejects inactive members. */
export const requireAuth = createMiddleware<AuthEnv>(async (c, next) => {
  const header = c.req.header('Authorization')
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined
  if (!token) throw unauthorized()

  // A token from another Supabase project can never verify here; say so instead of "expired".
  const issuer = tokenIssuer(token)
  const expected = new URL('/auth/v1', env.SUPABASE_URL).toString()
  if (issuer && issuer !== expected) {
    console.error(`Auth: token issued by ${issuer}, but SUPABASE_URL expects ${expected}`)
    throw serverMisconfigured(
      `This server uses a different Supabase project (${new URL(expected).host}) than the app ` +
        `(${new URL(issuer).host}). Set the server's SUPABASE_URL to the app's VITE_SUPABASE_URL.`,
    )
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data.user) {
    console.error('Auth: getUser failed:', error?.status, error?.code, error?.message)
    if (error && /api key/i.test(error.message)) {
      throw serverMisconfigured('Supabase rejected the server’s SUPABASE_SECRET_KEY. Check it is this project’s secret key.')
    }
    throw unauthorized('Invalid or expired session')
  }

  const { data: profile } = await supabaseAdmin.from('profiles').select('*').eq('id', data.user.id).maybeSingle()
  if (!profile) throw forbidden('No member profile for this account')
  if (!profile.active) throw forbidden('Your membership is not active')

  c.set('userId', data.user.id)
  c.set('profile', profile as Profile)
  c.set('db', supabaseForUser(token))
  await next()
})

export const requireAdmin = createMiddleware<AuthEnv>(async (c, next) => {
  if (!c.get('profile').is_admin) throw forbidden('Admins only')
  await next()
})

export const requireRole = (role: MemberRole) =>
  createMiddleware<AuthEnv>(async (c, next) => {
    if (c.get('profile').role !== role) throw forbidden(`Only ${role}s can do this`)
    await next()
  })
