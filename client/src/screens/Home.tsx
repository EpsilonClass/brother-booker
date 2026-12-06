import { StatusContext, useAsync, useStatusState } from '../app/hooks'
import { api } from '../lib/api'
import { DEMO } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { BrotherHome } from './BrotherHome'
import { PledgeHome } from './PledgeHome'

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
        ? 'Drag across a row to add or remove free time'
        : `Signed in as ${me.email}`,
  )
  const classes = useAsync(() => api.classes(), [])
  const convs = useAsync(() => api.conversations(), [])
  const unread = convs.data ? convs.data.filter((c) => c.unread).length : null
  const props = { me, classes: classes.data ?? [], unread, onSignOut, onProfileChange }

  return (
    <StatusContext.Provider value={status}>
      <div className="app">{me.role === 'pledge' ? <PledgeHome {...props} /> : <BrotherHome {...props} />}</div>
    </StatusContext.Provider>
  )
}
