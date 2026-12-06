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
    let current: string | undefined
    const onSession = (session: Session | null) => {
      if (session?.user.id === current) return
      current = session?.user.id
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
        <div className="statusbar">
          <div>Loading</div>
          <div className="grow" />
        </div>
      </div>
    )
  }
  if (state.kind === 'signed-out') return <Login notice={state.notice} onDemo={() => void loadMe()} />
  return <Home me={state.me} onSignOut={signOut} onProfileChange={(me) => setState({ kind: 'signed-in', me })} />
}
