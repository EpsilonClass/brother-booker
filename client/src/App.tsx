import { useEffect, useState } from 'react'
import { api, ApiError, errorMessage } from './lib/api'
import { onSessionChange, signOut, takeAuthRedirectError } from './lib/auth'
import type { Profile } from './lib/types'
import { Home } from './screens/Home'
import { Login } from './screens/Login'

type State =
  | { kind: 'loading' }
  | { kind: 'signed-out'; notice?: string }
  | { kind: 'signed-in'; me: Profile }

// Read once at load (not in an effect, which StrictMode runs twice in dev).
const redirectError = takeAuthRedirectError()

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    async function loadMe() {
      try {
        const me = await api.me()
        if (live) setState({ kind: 'signed-in', me })
      } catch (err) {
        // 401/403 from /profiles/me: no profile or membership deactivated. Don't keep a useless session around.
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) await signOut()
        if (live) setState({ kind: 'signed-out', notice: errorMessage(err) })
      }
    }
    const unsubscribe = onSessionChange((session) => {
      if (session) void loadMe()
      else setState((s) => (s.kind === 'signed-out' ? s : { kind: 'signed-out', notice: redirectError ?? undefined }))
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [])

  if (state.kind === 'loading') {
    return (
      <div className="app">
        <div className="auth muted">Loading...</div>
      </div>
    )
  }
  if (state.kind === 'signed-out') return <Login notice={state.notice} />
  return (
    <Home
      me={state.me}
      onSignOut={() => void signOut()}
      onProfileChange={(me) => setState({ kind: 'signed-in', me })}
    />
  )
}
