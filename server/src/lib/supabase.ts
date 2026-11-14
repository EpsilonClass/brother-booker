import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { env } from '../config/env.js'

const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }

/**
 * Service-role client. BYPASSES RLS — every use must be preceded by an
 * explicit authorization check in the route handler.
 */
export const supabaseAdmin: SupabaseClient = createClient(
  env.SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  noSession,
)

/** Client that acts as the calling user, so RLS policies apply. */
export function supabaseForUser(accessToken: string): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    ...noSession,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  })
}
