import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'

/**
 * Sign-in by emailed link (Supabase's Magic Link email). The link goes through Supabase and
 * back to this site with the session in the URL, which supabase-js picks up on load
 * (see supabase.ts). Passwords are refused by the access-token hook, and the roster hook
 * rejects anyone who isn't on the roster.
 */

/** Only chapter (Northeastern) addresses can sign in. */
export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

export function isChapterEmail(email: string) {
  return /^[^@\s]+@northeastern\.edu$/.test(normalizeEmail(email))
}

/**
 * Email a sign-in link that returns to this site. Throws with Supabase's message on failure.
 * The site's URL must be in Supabase → Authentication → URL Configuration → Redirect URLs,
 * or Supabase sends the member to the Site URL instead.
 */
export async function sendLoginLink(email: string) {
  const { error } = await supabase.auth.signInWithOtp({
    email: normalizeEmail(email),
    options: { shouldCreateUser: true, emailRedirectTo: window.location.origin },
  })
  if (error) throw error
}

/**
 * If Supabase redirected back with an auth error (for example an expired email link:
 * `#error=access_denied&error_code=otp_expired&error_description=...`), return a message
 * for it and remove it from the address bar. Call once on load.
 */
export function takeAuthRedirectError(): string | null {
  const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search.slice(1))
  const code = params.get('error_code')
  const description = params.get('error_description')
  if (!code && !params.get('error')) return null
  window.history.replaceState(null, '', window.location.pathname)
  if (code === 'otp_expired') {
    return 'That sign-in link expired or was already used. Enter your email to get a new one.'
  }
  return description ?? 'Sign-in failed. Please try again.'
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
