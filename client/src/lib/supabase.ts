import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

/**
 * Demo mode runs the whole UI on in-memory sample data (see `demo.ts`).
 * It is on when Supabase isn't configured, or when VITE_DEMO=true.
 */
export const DEMO = import.meta.env.VITE_DEMO === 'true' || !url || !key

/** Browser Supabase client. Used only for sign-in; all data goes through the API. */
export const supabase: SupabaseClient | null = DEMO ? null : createClient(url!, key!)
