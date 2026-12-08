import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { api, ApiError, errorMessage } from './lib/api'
import { getDemoRole, setDemoRole } from './lib/demo'
import { DEMO, supabase } from './lib/supabase'
import type { Profile } from './lib/types'
import { Home } from './screens/Home'
import { Login } from './screens/Login'

type State =
  | { kind: 'loading' }
  | { kind: 'signed-out'; notice?: string }
  | { kind: 'signed-in'; me: Profile }

export default function App() {
  const [state, setState] = useState<State>(() =>
    DEMO && !getDemoRole() ? { kind: 'signed-out' } : { kind: 'loading' },
  )

  async function loadMe() {
    try {
      setState({ kind: 'signed-in', me: await api.me() })
    } catch (err) {
      // 403: no profile or membership deactivated. Don't keep a useless session around.
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) await supabase?.auth.signOut()
      setState({ kind: 'signed-out', notice: errorMessage(err) })
    }
  }

  useEffect(() => {
    if (DEMO) {
      if (getDemoRole()) void loadMe()
      return
    }
    // undefined = no session seen yet, null = signed out. Starting at undefined means the
    // first signed-out check still runs, so the app leaves the loading screen.
    let current: string | null | undefined
    const onSession = (session: Session | null) => {
      const id = session?.user.id ?? null
      if (id === current) return
      current = id
      if (session) void loadMe()
      else setState({ kind: 'signed-out' })
    }
    void supabase!.auth.getSession().then(({ data }) => onSession(data.session))
    const { data } = supabase!.auth.onAuthStateChange((_event, session) => onSession(session))
    return () => data.subscription.unsubscribe()
  }, [])

  async function signOut() {
    if (DEMO) {
      setDemoRole(null)
      setState({ kind: 'signed-out' })
    } else {
      await supabase!.auth.signOut()
    }
  }

  if (state.kind === 'loading') {
    return (
      <div className="app">
        <div className="auth muted">Loading...</div>
      </div>
    )
  }
  if (state.kind === 'signed-out') return <Login notice={state.notice} onDemo={() => void loadMe()} />
  return <Home me={state.me} onSignOut={signOut} onProfileChange={(me) => setState({ kind: 'signed-in', me })} />
}
