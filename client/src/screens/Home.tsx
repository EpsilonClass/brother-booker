import { useState } from 'react'
import { StatusContext, useAsync, usePolling, useStatusState } from '../app/hooks'
import { api } from '../lib/api'
import { DEMO } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { BrotherHome } from './BrotherHome'
import { Messages } from './Messages'
import { PledgeHome } from './PledgeHome'
import { ProfileDialog, StatusLine, TopBar } from './shared'

const CONVERSATIONS_POLL_MS = 5_000

type View ={ kind: 'home' } | { kind: 'messages'; with?: string }

export function Home({
  me,
  onSignOut,
  onProfileChange,
}: {
  me: Profile
  onSignOut: () => void
  onProfileChange: (p: Profile) => void
}) {
  const status = useStatusState(
    DEMO
      ? 'Demo mode: sample data, nothing is saved'
      : me.role === 'brother'
        ? 'Drag down a day to add or remove free time'
        : `Signed in as ${me.email}`,
  )
  const [view, setView] = useState<View>({ kind: 'home' })
  const [profileOpen, setProfileOpen] = useState(false)
  const classes = useAsync(() => api.classes(), [])
  const convs = useAsync(() => api.conversations(), [])
  const unread = convs.data ? convs.data.filter((c) => c.unread).length : null
  // Keep the unread badge (and the Messages list) fresh on every screen.
  usePolling(convs.reload, CONVERSATIONS_POLL_MS)

  const go = (v: View) => {
    setView(v)
    convs.reload()
    window.scrollTo(0, 0)
  }
  const onMessage = (userId: string) => go({ kind: 'messages', with: userId })
  const props = { me, classes: classes.data ?? [], onMessage }

  return (
    <StatusContext.Provider value={status}>
      <div className="app">
        <TopBar
          me={me}
          unread={unread}
          page={view.kind === 'messages' ? 'messages' : 'dashboard'}
          onDashboard={() => go({ kind: 'home' })}
          onMessages={() => go({ kind: 'messages' })}
          onProfile={() => setProfileOpen(true)}
          onSignOut={onSignOut}
        />
        {view.kind === 'messages' ? (
          <Messages
            key={view.with ?? 'inbox'}
            me={me}
            conversations={convs.data}
            reloadConversations={convs.reload}
            startWith={view.with}
          />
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
            onClose={() => setProfileOpen(false)}
          />
        )}
      </div>
    </StatusContext.Provider>
  )
}
