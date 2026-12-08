import { useState } from 'react'
import { StatusContext, useAsync, usePolling, useStatusState } from '../app/hooks'
import { api } from '../lib/api'
import { useInbox, useOnlineMembers } from '../lib/realtime'
import { DEMO } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { BrotherHome } from './BrotherHome'
import { Messages } from './Messages'
import { PledgeHome } from './PledgeHome'
import { ProfileDialog, StatusLine, TopBar, type NavTab } from './shared'

// Realtime pushes changes; polling is only a safety net (demo mode has no realtime).
const CONVERSATIONS_POLL_MS = DEMO ? 5_000 : 60_000

/** One tab per place. Pledges: home, progress, messages. Brothers add free time. */
export type Tab = 'home' | 'progress' | 'free'
type View = { kind: 'tab'; tab: Tab } | { kind: 'messages'; with?: string }

export function Home({
  me,
  onSignOut,
  onProfileChange,
}: {
  me: Profile
  onSignOut: () => void
  onProfileChange: (p: Profile) => void
}) {
  // No standing hint: the status line only reports what you just did. Demo mode is flagged in the top bar.
  const status = useStatusState('')
  const [view, setView] = useState<View>({ kind: 'tab', tab: 'home' })
  const [profileOpen, setProfileOpen] = useState(false)
  const classes = useAsync(() => api.classes(), [])
  const convs = useAsync(() => api.conversations(), [])
  const unread = convs.data ? convs.data.filter((c) => c.unread).length : null
  // Keep the unread badge (and the Messages list) fresh on every screen.
  useInbox(me.id, convs.reload, convs.reload)
  usePolling(convs.reload, CONVERSATIONS_POLL_MS)
  const online = useOnlineMembers(me.id)

  const go = (v: View) => {
    setView(v)
    convs.reload()
    window.scrollTo(0, 0)
  }
  const onMessage = (userId: string) => go({ kind: 'messages', with: userId })
  const tab = view.kind === 'tab' ? view.tab : 'home'
  const props = { me, classes: classes.data ?? [], tab, onTab: (t: Tab) => go({ kind: 'tab', tab: t }), onMessage }
  const tabs: NavTab[] = [
    { id: 'home', label: 'Home' },
    { id: 'progress', label: 'Progress' },
    ...(me.role === 'brother' ? [{ id: 'free', label: 'Free time' }] : []),
    { id: 'messages', label: 'Messages' },
  ]
  // Pledge and brother homes need the class list (for the order rule), so wait for it.
  const classesReady = classes.data !== null

  return (
    <StatusContext.Provider value={status}>
      <div className="app">
        <TopBar
          me={me}
          unread={unread}
          demo={DEMO}
          tabs={tabs}
          page={view.kind === 'messages' ? 'messages' : view.tab}
          onNavigate={(id) => go(id === 'messages' ? { kind: 'messages' } : { kind: 'tab', tab: id as Tab })}
          onProfile={() => setProfileOpen(true)}
          onSignOut={onSignOut}
        />
        {view.kind === 'messages' ? (
          <Messages
            key={view.with ?? 'inbox'}
            me={me}
            conversations={convs.data}
            online={online}
            reloadConversations={convs.reload}
            startWith={view.with}
          />
        ) : classes.error ? (
          <main className="page">
            <div className="error-text">{classes.error}</div>
          </main>
        ) : !classesReady ? (
          <main className="page">
            <p className="muted">Loading...</p>
          </main>
        ) : me.role === 'pledge' ? (
          <PledgeHome {...props} />
        ) : (
          <BrotherHome {...props} />
        )}
        <StatusLine />
        {profileOpen && (
          <ProfileDialog
            me={me}
            className={classes.data?.find((c) => c.id === me.class_id)?.name}
            onSaved={onProfileChange}
            onSignOut={onSignOut}
            onClose={() => setProfileOpen(false)}
          />
        )}
      </div>
    </StatusContext.Provider>
  )
}
