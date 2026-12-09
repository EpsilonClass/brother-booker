import { useEffect, useState, type FormEvent } from 'react'
import { errorMessage } from '../lib/api'
import { isChapterEmail, normalizeEmail, sendLoginLink } from '../lib/auth'
import { Button } from '../ui/controls'

/** Supabase refuses a second email to the same address within 60 seconds. */
const RESEND_SECONDS = 60

/**
 * Sign-in by emailed link (passwords are refused by the access-token hook).
 * The roster hook rejects anyone who isn't on the KTP roster. Clicking the link brings the
 * member back here signed in; App picks up the session.
 */
export function Login({ notice }: { notice?: string | null }) {
  const [email, setEmail] = useState('')
  const [step, setStep] = useState<'email' | 'sent'>('email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(notice ?? null)
  const [wait, setWait] = useState(0)

  const normalized = normalizeEmail(email)
  const validEmail = isChapterEmail(email)

  // Count down until another link can be requested.
  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  async function send(e?: FormEvent) {
    e?.preventDefault()
    if (!validEmail || busy) return
    setBusy(true)
    setError(null)
    try {
      await sendLoginLink(normalized)
      setStep('sent')
      setWait(RESEND_SECONDS)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app">
      <div className="auth">
        <div className="auth-inner">
          <span className="brand">ΚΘΠ Brother Booker</span>
          <h1>Log in</h1>
          <div className="card">
            {error && <div className="error-text">{error}</div>}

            {step === 'email' ? (
              <form onSubmit={send} className="stack" style={{ gap: 24 }}>
                <div>
                  <label className="label" htmlFor="email">
                    Email
                  </label>
                  <input
                    id="email"
                    className="field"
                    type="email"
                    autoComplete="email"
                    placeholder="you@northeastern.edu"
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <Button type="submit" primary block disabled={busy || !validEmail}>
                  {busy ? 'Sending...' : 'Email me a sign-in link'}
                </Button>
                <p className="muted small">We'll email you a link that signs you in.</p>
              </form>
            ) : (
              <div className="stack" style={{ gap: 24 }}>
                <div>
                  <div style={{ fontWeight: 600 }}>Check your email</div>
                  <p className="muted small" style={{ marginTop: 8 }}>
                    We sent a sign-in link to {normalized}. Open it on this device or any other. It works once. Check
                    your junk folder if it isn't there in a minute.
                  </p>
                </div>
                <Button block disabled={busy || wait > 0} onClick={() => void send()}>
                  {busy ? 'Sending...' : wait > 0 ? `Send again in ${wait}s` : 'Send again'}
                </Button>
                <div>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setStep('email')
                      setError(null)
                    }}
                  >
                    Use a different email
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
