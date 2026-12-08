import { useEffect, useState, type HTMLAttributes, type ReactNode } from 'react'
import { useStatus } from '../app/hooks'
import { api } from '../lib/api'
import type { Profile } from '../lib/types'
import { Button, Dialog } from '../ui/controls'
import { roleLabel } from './util'

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

export interface NavTab {
  id: string
  label: string
}

export function TopBar({
  me,
  unread,
  tabs,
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
  const label = (t: NavTab) => (t.id === 'messages' && unread ? `Messages, ${unread} unread` : t.label)
  const badge = (t: NavTab) => t.id === 'messages' && !!unread && <span className="badge">{unread}</span>
  return (
    <>
      <header className="topbar">
        <span className="brand">ΚΘΠ Brother Booker</span>
        <span className="spacer" />
        <button type="button" className="navlink" aria-current={page === 'dashboard' ? 'page' : undefined} onClick={onDashboard}>
          Home
        </button>
        <button
          type="button"
          className="navlink"
          aria-current={page === 'messages' ? 'page' : undefined}
          aria-label={messagesLabel}
          onClick={onMessages}
        >
          Messages
          {badge}
        </button>
        <button type="button" className="navlink" onClick={onProfile}>
          Profile
        </button>
        <span className="who">
          {me.full_name}
          {me.is_admin ? ' · Admin' : ''}
        </span>
        <button type="button" className="navlink signout" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      {/* Phone: the same places as a bottom tab bar. Sign out lives in Profile. */}
      <nav className="tabbar" aria-label="Main">
        {tabs.map((t) => (
          <button key={t.id} type="button" aria-current={page === t.id ? 'page' : undefined} aria-label={label(t)} onClick={() => onNavigate(t.id)}>
            {t.label}
            {badge(t)}
          </button>
        ))}
        <button type="button" onClick={onProfile}>
          Profile
        </button>
      </nav>
    </>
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
          {d.toLocaleDateString('en-US', { weekday: 'short' })}{' '}
          <span className="date">{d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })}</span>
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
  // Show each new message.
  if (status.message !== shown) {
    setShown(status.message)
    setHidden(false)
  }
  const isError = status.message.startsWith('Error')
  // Messages fade after a few seconds so they never sit on top of content; errors stay until clicked.
  useEffect(() => {
    if (!status.message || isError || status.busy) return
    const t = setTimeout(() => setHidden(true), 5000)
    return () => clearTimeout(t)
  }, [status.message, status.busy, isError])
  if (hidden || !status.message) return null
  return (
    <div className={`status-line ${isError ? 'error' : ''}`} role="status" onClick={() => setHidden(true)}>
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
  ok = 'Confirm',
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
  onSignOut,
  onClose,
}: {
  me: Profile
  className?: string
  onSaved: (p: Profile) => void
  onSignOut: () => void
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
      <div>
        <div style={{ fontWeight: 600 }}>{me.full_name}</div>
        <div className="small">
          {roleLabel(me.role)}
          {className ? ` · ${className}` : ''} · {me.email}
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
        <Button ghost onClick={onSignOut}>
          Sign out
        </Button>
        <span className="spacer" />
        <Button onClick={onClose}>Cancel</Button>
        <Button primary onClick={save} disabled={status.busy}>
          Save profile
        </Button>
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Progress numbers: each color is printed right on its number, so there is no legend to decode
// ---------------------------------------------------------------------------

export type StatTone = 'done' | 'booked' | 'todo' | 'waiting' | 'exempt'

/** A row of big numbers, each topped by its own color, and a bar of the same colors under them. */
export function Stats({
  items,
  bar,
  barLabel,
}: {
  items: { tone: StatTone; n: number; label: string; sub?: string }[]
  /** Segment sizes for the bar, in the same order as the first items; exempt is never in the bar. */
  bar: number[]
  barLabel: string
}) {
  const barItems = items.filter((i) => i.tone !== 'exempt')
  return (
    <>
      <div className="stats" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((s) => (
          <div className={`stat ${s.tone}`} key={s.label}>
            <div className="n">{s.n}</div>
            <div className="l">{s.label}</div>
            {s.sub && <div className="s">{s.sub}</div>}
          </div>
        ))}
      </div>
      <div className="mbar" role="img" aria-label={barLabel}>
        {barItems.map((s, k) => (
          <i key={s.label} className={s.tone} style={{ flex: bar[k] }} />
        ))}
      </div>
    </>
  )
}
