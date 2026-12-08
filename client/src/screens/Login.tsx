import { useState, type FormEvent } from 'react'
import { setDemoRole } from '../lib/demo'
import { DEMO, supabase } from '../lib/supabase'
import type { MemberRole } from '../lib/types'
import { Button } from '../ui/controls'

/**
 * Sign-in by emailed 6-digit code (passwords are refused by the access-token hook).
 * The roster hook rejects anyone who isn't on the KTP roster.
 */
export function Login({ onDemo, notice }: { onDemo: (role: MemberRole) => void; notice?: string | null }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(notice ?? null)

  const normalized = email.trim().toLowerCase()
  const validEmail = /^[^@\s]+@northeastern\.edu$/.test(normalized)

  async function sendCode(e: FormEvent) {
    e.preventDefault()
    if (!supabase || !validEmail) return
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithOtp({ email: normalized, options: { shouldCreateUser: true } })
    setBusy(false)
    if (error) {
      setError(error.message)
      return
    }
    setStep('code')
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    if (!supabase) return
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.verifyOtp({ email: normalized, token: code.trim(), type: 'email' })
    setBusy(false)
    if (error) setError(error.message)
    // On success App picks up the new session from onAuthStateChange.
  }

  function demo(role: MemberRole) {
    setDemoRole(role)
    onDemo(role)
  }

  return (
    <div className="app">
      <div className="auth">
        <div className="auth-inner">
          <span className="brand">ΚΘΠ Brother Booker</span>
          <h1>Log in</h1>
          <div className="card">
            {error && <div className="error-text">{error}</div>}

            {DEMO ? (
              <>
                <p className="muted">Demo mode: sample data, nothing is saved.</p>
                <div className="stack">
                  <Button primary block onClick={() => demo('pledge')}>
                    Continue as pledge
                  </Button>
                  <Button block onClick={() => demo('brother')}>
                    Continue as brother
                  </Button>
                </div>
              </>
            ) : step === 'email' ? (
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
                <p className="muted small">We'll email you a 6-digit sign-in code.</p>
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
                    placeholder="6-digit code"
                    autoFocus
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    style={{ letterSpacing: code ? 6 : undefined }}
                  />
                  <p className="muted small" style={{ marginTop: 8 }}>
                    Sent to {normalized}
                  </p>
                </div>
                <Button type="submit" primary block disabled={busy || code.length !== 6}>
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
