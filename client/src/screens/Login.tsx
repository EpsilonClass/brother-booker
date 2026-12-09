import { useState, type FormEvent } from 'react'
import { errorMessage } from '../lib/api'
import { CODE_MAX, CODE_MIN, isChapterEmail, normalizeEmail, sendLoginCode, verifyLoginCode } from '../lib/auth'
import { Button } from '../ui/controls'

/**
 * Sign-in by emailed one-time code (passwords are refused by the access-token hook).
 * The roster hook rejects anyone who isn't on the KTP roster.
 */
export function Login({ notice }: { notice?: string | null }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(notice ?? null)

  const normalized = normalizeEmail(email)
  const validEmail = isChapterEmail(email)

  async function sendCode(e: FormEvent) {
    e.preventDefault()
    if (!validEmail) return
    setBusy(true)
    setError(null)
    try {
      await sendLoginCode(normalized)
      setStep('code')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      // On success App picks up the new session from onSessionChange.
      await verifyLoginCode(normalized, code)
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
              <form onSubmit={sendCode} className="stack" style={{ gap: 24 }}>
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
                  {busy ? 'Sending...' : 'Send code'}
                </Button>
                <p className="muted small">We'll email you a sign-in code.</p>
              </form>
            ) : (
              <form onSubmit={verify} className="stack" style={{ gap: 24 }}>
                <div>
                  <label className="label" htmlFor="code">
                    Code
                  </label>
                  <input
                    id="code"
                    className="field"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="Code from the email"
                    autoFocus
                    maxLength={CODE_MAX}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    style={{ letterSpacing: code ? 6 : undefined }}
                  />
                  <p className="muted small" style={{ marginTop: 8 }}>
                    Sent to {normalized}
                  </p>
                </div>
                <Button type="submit" primary block disabled={busy || code.length < CODE_MIN}>
                  {busy ? 'Signing in...' : 'Sign in'}
                </Button>
                <div>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setStep('email')
                      setCode('')
                    }}
                  >
                    Use a different email
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
