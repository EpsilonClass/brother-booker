import { useState, type ReactNode } from 'react'
import { useNow, useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { Booking, MemberRole, Profile } from '../lib/types'
import { formatCountdown, formatDay, formatSpan } from '../lib/time'
import { Button, Dialog, GroupBox } from '../ui/controls'
import { roleLabel } from './util'

// ---------------------------------------------------------------------------
// Header strip
// ---------------------------------------------------------------------------

export function Header({
  me,
  unread,
  children,
  onProfile,
  onSignOut,
}: {
  me: Profile
  unread: number | null
  children?: ReactNode
  onProfile: () => void
  onSignOut: () => void
}) {
  return (
    <header className="toolbar">
      <span className="brand">KTP Brother Booker</span>
      <span className="sep" />
      <span>{me.full_name}</span>
      {me.is_admin && <span className="caps">Admin</span>}
      <span className="sep" />
      {children}
      {unread !== null && (
        <>
          <span>{unread ? `${unread} new message${unread === 1 ? '' : 's'}` : 'No new messages'}</span>
          <span className="sep" />
        </>
      )}
      <span className="spacer" />
      <Button onClick={onProfile}>Profile...</Button>
      <Button onClick={onSignOut}>Sign out</Button>
    </header>
  )
}

// ---------------------------------------------------------------------------
// Next interview: the hero LCD readout
// ---------------------------------------------------------------------------

export function NextInterview({
  booking,
  viewer,
  children,
}: {
  booking: Booking | null
  viewer: MemberRole
  children: ReactNode
}) {
  const now = useNow(1000)
  const slot = booking?.slot
  const start = slot ? new Date(slot.start).getTime() : 0
  const end = slot ? new Date(slot.end).getTime() : 0
  const live = slot && start <= now && now < end
  const other = booking ? (viewer === 'pledge' ? booking.brother : booking.pledge) : null

  return (
    <GroupBox caption="Next interview" style={{ width: 440, flex: 'none' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className={`well lcd ${slot ? '' : 'dim'}`} aria-live="off">
          {!slot ? '--:--:--' : live ? 'NOW' : formatCountdown(start - now)}
        </div>
        {slot && booking ? (
          <div className="kv" style={{ columnGap: 12, rowGap: 2 }}>
            <span className="caps">{booking.status}</span>
            <span>
              {formatDay(slot.start)}, {formatSpan(slot)}
            </span>
            <span className="k">With</span>
            <span>{other?.full_name ?? 'Unknown'}</span>
            <span className="k">At</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 340 }}>
              {booking.location}
            </span>
          </div>
        ) : (
          <div className="kv" style={{ rowGap: 2 }}>
            <span className="caps">None scheduled</span>
            <span />
            <span>&nbsp;</span>
            <span />
            <span>&nbsp;</span>
          </div>
        )}
        <div className="row" style={{ marginTop: 4 }}>
          {children}
        </div>
      </div>
    </GroupBox>
  )
}

// ---------------------------------------------------------------------------
// Status bar
// ---------------------------------------------------------------------------

export function StatusBar({ right }: { right: string }) {
  const status = useStatus()
  return (
    <footer className="statusbar">
      <div>{status.busy ? 'Working' : 'Ready'}</div>
      <div className="grow">{status.message}</div>
      <div>{right}</div>
    </footer>
  )
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

export function ConfirmDialog({
  title,
  message,
  ok = 'OK',
  onOk,
  onClose,
}: {
  title: string
  message: ReactNode
  ok?: string
  onOk: () => Promise<unknown> | void
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog title={title} onClose={onClose} width={420}>
      <div>{message}</div>
      <div className="row">
        <Button
          primary
          autoFocus
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            await onOk()
            onClose()
          }}
        >
          {ok}
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Dialog>
  )
}

export function ProfileDialog({
  me,
  className,
  onSaved,
  onClose,
}: {
  me: Profile
  className?: string
  onSaved: (p: Profile) => void
  onClose: () => void
}) {
  const status = useStatus()
  const [bio, setBio] = useState(me.bio ?? '')
  const save = async () => {
    const p = await status.run('Saving profile', () => api.updateMe({ bio }), 'Profile saved')
    if (p) onSaved(p)
    onClose()
  }
  return (
    <Dialog title="Profile" onClose={onClose} width={480}>
      <GroupBox caption="Member">
        <div className="kv">
          <span className="k">Name</span>
          <span>{me.full_name}</span>
          <span className="k">Email</span>
          <span>{me.email}</span>
          <span className="k">Class</span>
          <span>{className ?? '-'}</span>
          <span className="k">Role</span>
          <span>{roleLabel(me.role)}</span>
        </div>
      </GroupBox>
      <GroupBox caption="Bio">
        <textarea
          className="field"
          rows={4}
          maxLength={2000}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          style={{ width: '100%' }}
          aria-label="Bio"
        />
      </GroupBox>
      <div className="row">
        <Button primary onClick={save} disabled={status.busy}>
          OK
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Dialog>
  )
}
