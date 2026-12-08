import { useState, type HTMLAttributes, type ReactNode } from 'react'
import { useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { Profile } from '../lib/types'
import { Button, Dialog } from '../ui/controls'
import { PersonIcon } from '../ui/icons'
import { roleLabel } from './util'

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

export function TopBar({
  me,
  unread,
  page,
  onDashboard,
  onMessages,
  onProfile,
  onSignOut,
}: {
  me: Profile
  unread: number | null
  page: 'dashboard' | 'messages'
  onDashboard: () => void
  onMessages: () => void
  onProfile: () => void
  onSignOut: () => void
}) {
  return (
    <header className="topbar">
      <span className="brand">Brother Booker</span>
      <span className="spacer" />
      <Button
        ghost
        size="small"
        className={page === 'dashboard' ? 'on' : ''}
        aria-current={page === 'dashboard' ? 'page' : undefined}
        onClick={onDashboard}
      >
        Dashboard
      </Button>
      <Button
        ghost
        size="small"
        className={page === 'messages' ? 'on' : ''}
        aria-current={page === 'messages' ? 'page' : undefined}
        onClick={onMessages}
        aria-label={unread ? `Messages, ${unread} unread` : 'Messages'}
      >
        Messages
        {!!unread && <span className="badge">{unread}</span>}
      </Button>
      <span className="who">
        {me.full_name}
        {me.is_admin ? ' · Admin' : ''}
      </span>
      <Button ghost size="small" onClick={onProfile}>
        Profile
      </Button>
      <Button ghost size="small" onClick={onSignOut}>
        Sign out
      </Button>
    </header>
  )
}

// ---------------------------------------------------------------------------
// Person card: icon + name, then a muted "where ... when" line
// ---------------------------------------------------------------------------

export function PersonCard({
  name,
  left,
  right,
  tag,
  done,
  onClick,
  children,
}: {
  name: string
  left?: ReactNode
  right?: ReactNode
  tag?: string
  done?: boolean
  onClick?: () => void
  children?: ReactNode
}) {
  const body = (
    <>
      <div className="name">
        <PersonIcon />
        <span>{name}</span>
        {tag && (
          <>
            <span className="spacer" />
            <span className="tag">{tag}</span>
          </>
        )}
      </div>
      {(left || right) && (
        <div className="meta">
          <span>{left}</span>
          <span>{right}</span>
        </div>
      )}
      {children}
    </>
  )
  const cls = `person ${done ? 'done' : ''}`
  return onClick ? (
    <button type="button" className={cls} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}

// ---------------------------------------------------------------------------
// Weekly time grid (days across, times down), as in the Figma availability screens
// ---------------------------------------------------------------------------

export function WeekGrid({
  days,
  rows,
  firstMinute,
  stepMin,
  today,
  cell,
}: {
  days: Date[]
  rows: number
  /** Minutes after midnight of the first row. */
  firstMinute: number
  stepMin: number
  today?: string
  cell: (day: number, row: number) => HTMLAttributes<HTMLDivElement>
}) {
  const label = (m: number) => {
    if (m % 60) return ''
    const h = (m / 60) % 24
    return h === 0 ? '12 am' : h === 12 ? '12 pm' : h > 12 ? `${h - 12} pm` : `${h} am`
  }
  return (
    <div className="week">
      <span />
      {days.map((d) => (
        <div key={d.toISOString()} className={`day-head ${d.toDateString() === today ? 'today' : ''}`}>
          <div>{d.toLocaleDateString('en-US', { weekday: 'short' })}</div>
          <div className="date">{d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })}</div>
        </div>
      ))}
      {Array.from({ length: rows }, (_, row) => {
        const m = firstMinute + row * stepMin
        const hourEnd = (m + stepMin) % 60 === 0
        return [
          <div key={`t${row}`} className="time">
            {label(m)}
          </div>,
          ...days.map((_, day) => {
            const { className = '', ...rest } = cell(day, row)
            const edges = [
              hourEnd && 'hour-end',
              day === 0 && 'first-col',
              day === days.length - 1 && 'last-col',
              row === 0 && 'first-row',
            ]
            return <div key={`${row}-${day}`} className={`slot ${edges.filter(Boolean).join(' ')} ${className}`} {...rest} />
          }),
        ]
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Status line: quiet feedback for the last action
// ---------------------------------------------------------------------------

export function StatusLine() {
  const status = useStatus()
  const [shown, setShown] = useState(status.message)
  const [hidden, setHidden] = useState(false)
  // Show each new message; the first (hint) message stays until something else happens.
  if (status.message !== shown) {
    setShown(status.message)
    setHidden(false)
  }
  if (hidden || !status.message) return null
  return (
    <div className="status-line" role="status" onClick={() => setHidden(true)}>
      {status.message}
    </div>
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
    <Dialog title={title} onClose={onClose} width={440}>
      <p>{message}</p>
      <div className="dialog-actions">
        <Button onClick={onClose}>Back</Button>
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
    // On failure the status bar shows the error; stay open so the draft isn't lost.
    if (!p) return
    onSaved(p)
    onClose()
  }
  return (
    <Dialog title="Profile" onClose={onClose} width={480}>
      <div className="row" style={{ gap: 14 }}>
        <PersonIcon size={40} />
        <div>
          <div style={{ fontSize: 17, fontWeight: 600 }}>{me.full_name}</div>
          <div className="muted small">
            {roleLabel(me.role)}
            {className ? ` · ${className}` : ''} · {me.email}
          </div>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="bio">
          Bio
        </label>
        <textarea
          id="bio"
          className="field"
          rows={4}
          maxLength={500}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
        />
      </div>
      <div className="dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button primary onClick={save} disabled={status.busy}>
          Save
        </Button>
      </div>
    </Dialog>
  )
}
