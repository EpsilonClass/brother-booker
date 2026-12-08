import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

if (!url || !key) {
  throw new Error(
    'Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY. Copy client/.env.example to .env.local and fill them in.',
  )
}

/**
 * Browser Supabase client. Used for sign-in (see `auth.ts`) and Realtime (see `realtime.ts`);
 * all data goes through the API (see `api.ts`).
 */
export const supabase: SupabaseClient = createClient(url, key)
