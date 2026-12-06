import { useState, type FormEvent } from 'react'
import { setDemoRole } from '../lib/demo'
import { DEMO, supabase } from '../lib/supabase'
import type { MemberRole } from '../lib/types'
import { Button, GroupBox } from '../ui/controls'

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
  const [status, setStatus] = useState('Ready')

  const normalized = email.trim().toLowerCase()
  const validEmail = /^[^@\s]+@northeastern\.edu$/.test(normalized)

  async function sendCode(e: FormEvent) {
    e.preventDefault()
    if (!supabase || !validEmail) return
    setBusy(true)
    setError(null)
    setStatus('Sending code...')
    const { error } = await supabase.auth.signInWithOtp({ email: normalized, options: { shouldCreateUser: true } })
    setBusy(false)
    if (error) {
      setError(error.message)
      setStatus('Ready')
      return
    }
    setStep('code')
    setStatus(`Code sent to ${normalized}`)
  }

  async function verify(e: FormEvent) {
    e.preventDefault()
    if (!supabase) return
    setBusy(true)
    setError(null)
    setStatus('Signing in...')
    const { error } = await supabase.auth.verifyOtp({ email: normalized, token: code.trim(), type: 'email' })
    setBusy(false)
    if (error) {
      setError(error.message)
      setStatus('Ready')
    }
    // On success App picks up the new session from onAuthStateChange.
  }

  function demo(role: MemberRole) {
    setDemoRole(role)
    onDemo(role)
  }

  return (
    <div className="app">
      <div style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
        <div className="dialog" style={{ width: 460 }}>
          <div className="title">Brother Booker</div>
          <div className="body">
            <div className="well lcd" style={{ height: 92, fontSize: 56 }} aria-label="Kappa Theta Pi">
              KTP
            </div>

            {error && <div className="error-text">{error}</div>}

            {DEMO ? (
              <GroupBox caption="Demo">
                <div className="row">
                  <Button primary onClick={() => demo('pledge')}>
                    Pledge view
                  </Button>
                  <Button onClick={() => demo('brother')}>Brother view</Button>
                </div>
              </GroupBox>
            ) : step === 'email' ? (
              <form onSubmit={sendCode} style={{ display: 'contents' }}>
                <GroupBox caption="Sign in">
                  <div className="form">
                    <label htmlFor="email">Email</label>
                    <input
                      id="email"
                      className="field"
                      type="email"
                      autoComplete="email"
                      autoFocus
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </GroupBox>
                <div className="row">
                  <Button type="submit" primary disabled={busy || !validEmail}>
                    Send code
                  </Button>
                </div>
              </form>
            ) : (
              <form onSubmit={verify} style={{ display: 'contents' }}>
                <GroupBox caption="Sign in">
                  <div className="form">
                    <span>Email</span>
                    <span>{normalized}</span>
                    <label htmlFor="code">Code</label>
                    <input
                      id="code"
                      className="field"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      maxLength={6}
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                      style={{ width: 110, letterSpacing: 4 }}
                    />
                  </div>
                </GroupBox>
                <div className="row">
                  <Button type="submit" primary disabled={busy || code.length !== 6}>
                    Sign in
                  </Button>
                  <Button
                    onClick={() => {
                      setStep('email')
                      setCode('')
                      setStatus('Ready')
                    }}
                  >
                    Back
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
      <div className="statusbar">
        <div>{busy ? 'Working' : 'Ready'}</div>
        <div className="grow">{DEMO ? 'Demo mode: sample data, nothing is saved' : status}</div>
        <div>Kappa Theta Pi</div>
      </div>
    </div>
  )
}
