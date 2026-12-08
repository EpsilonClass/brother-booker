import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'

/**
 * Sign-in by emailed 6-digit code. Passwords are refused by the access-token hook,
 * and the roster hook rejects anyone who isn't on the roster.
 */

/** Only chapter (Northeastern) addresses can sign in. */
export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

export function isChapterEmail(email: string) {
  return /^[^@\s]+@northeastern\.edu$/.test(normalizeEmail(email))
}

/** Email a sign-in code. Throws with the server's message on failure. */
export async function sendLoginCode(email: string) {
  const { error } = await supabase.auth.signInWithOtp({
    email: normalizeEmail(email),
    options: { shouldCreateUser: true },
  })
  if (error) throw error
}

/** Exchange the emailed code for a session. `onSessionChange` fires on success. */
export async function verifyLoginCode(email: string, code: string) {
  const { error } = await supabase.auth.verifyOtp({ email: normalizeEmail(email), token: code.trim(), type: 'email' })
  if (error) throw error
}

export async function signOut() {
  await supabase.auth.signOut()
}

/** The current access token, refreshed by supabase-js if it is about to expire. */
export async function getAccessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

/**
 * Call `onChange` with the current session right away, then whenever the signed-in user
 * changes (token refreshes for the same user are ignored). Returns an unsubscribe function.
 */
export function onSessionChange(onChange: (session: Session | null) => void): () => void {
  // undefined = nothing reported yet, so the first signed-out check still fires.
  let current: string | null | undefined
  const report = (session: Session | null) => {
    const id = session?.user.id ?? null
    if (id === current) return
    current = id
    onChange(session)
  }
  void supabase.auth.getSession().then(({ data }) => report(data.session))
  const { data } = supabase.auth.onAuthStateChange((_event, session) => report(session))
  return () => data.subscription.unsubscribe()
}
