import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useMedia, useAsync } from '../app/hooks'
import { api, errorMessage } from '../lib/api'
import { useConversationChannel } from '../lib/realtime'
import type { ConversationSummary, Message, Profile } from '../lib/types'
import { formatDay, formatShortDay, formatTime } from '../lib/time'
import { Button } from '../ui/controls'
import { roleLabel } from './util'

/** "3:05 PM" today, "Dec 5" otherwise. */
function when(iso: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? formatTime(d) : formatShortDay(d)
}

/** Merge message lists by id, oldest to newest. */
function mergeMessages(...lists: Message[][]) {
  const byId = new Map<string, Message>()
  for (const list of lists) for (const m of list) byId.set(m.id, m)
  return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at))
}

/**
 * 1:1 messages: conversation list on the left, the open chat on the right.
 * New messages and read receipts arrive over Supabase Realtime.
 */
export function Messages({
  me,
  conversations,
  online,
  reloadConversations,
  startWith,
}: {
  me: Profile
  conversations: ConversationSummary[] | null
  /** Ids of members currently online. */
  online: ReadonlySet<string>
  reloadConversations: () => void
  /** Open (creating if needed) the conversation with this member. */
  startWith?: string
}) {
  const [selected, setSelected] = useState<string | null>(null)
  // Phone only: show the conversation (true) or the list (false). Desktop shows both.
  const narrow = useMedia('(max-width: 720px)')
  const [phoneChat, setPhoneChat] = useState(!!startWith)

  // Open the requested conversation (creating it if needed), or else the most recent one.
  const started = useAsync(
    () => (startWith ? api.startConversation(startWith) : Promise.resolve(null)),
    [startWith],
  )
  useEffect(() => {
    if (started.data) reloadConversations()
  }, [started.data, reloadConversations])
  const starting = !!startWith && !started.data && !started.error
  const current = selected ?? started.data?.id ?? (starting ? null : (conversations?.[0]?.id ?? null))

  // Home polls the conversation list, so it stays fresh here too.
  const open = conversations?.find((c) => c.id === current) ?? null

  return (
    <main className="page stack" style={{ gap: 24 }}>
      <h1 className="sm">Messages</h1>
      {started.error && <div className="error-text">{started.error}</div>}
      <div className={`messenger ${phoneChat && !started.error ? 'has-chat' : ''}`}>
        <nav className="conv-list" aria-label="Conversations">
          {conversations === null && <div className="empty">Loading...</div>}
          {conversations?.length === 0 && (
            <div className="empty">
              No conversations yet. Use the Message button on an interview or a brother to start one.
            </div>
          )}
          {conversations?.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`conv ${c.id === current ? 'on' : ''} ${c.unread ? 'unread' : ''}`}
              onClick={() => {
                setSelected(c.id)
                setPhoneChat(true)
              }}
            >
              <span className="conv-text">
                <span className="conv-name">
                  {c.other && online.has(c.other.id) && <i className="presence" aria-label="Online" />}
                  {c.other?.full_name ?? 'Unknown member'}
                </span>
                <span className="muted small">{c.other ? roleLabel(c.other.role) : ''}</span>
              </span>
              <span className="conv-side">
                <span className="muted small">{when(c.last_message_at)}</span>
                {c.unread && <i className="dot" aria-label="Unread" />}
              </span>
            </button>
          ))}
        </nav>

        {open && (!narrow || (phoneChat && !started.error)) ? (
          <Chat
            key={open.id}
            me={me}
            conversation={open}
            online={!!open.other && online.has(open.other.id)}
            onChange={reloadConversations} onBack={() => setPhoneChat(false)} />
        ) : (
          <div className="chat chat-empty muted">{starting ? 'Opening conversation...' : 'Select a conversation'}</div>
        )}
      </div>
    </main>
  )
}

function Chat({
  me,
  conversation,
  online,
  onChange,
  onBack,
}: {
  me: Profile
  conversation: ConversationSummary
  online: boolean
  onChange: () => void
  onBack: () => void
}) {
  const page = useAsync(() => api.messages(conversation.id), [conversation.id])
  const [older, setOlder] = useState<Message[]>([])
  // Messages that arrived after the first page loaded (pushed, or our own sends).
  const [live, setLive] = useState<Message[]>([])
  const [olderBefore, setOlderBefore] = useState<string | null | undefined>(undefined)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  const addLive = (m: Message) => setLive((l) => (l.some((x) => x.id === m.id) ? l : [...l, m]))
  useConversationChannel(conversation.id, {
    onMessage: addLive,
    // Their read position drives "Seen"; it lives on the conversation summary.
    onRead: (r) => r.user_id !== me.id && onChange(),
    // Catch up on anything sent while the socket was down.
    onResync: page.reload,
  })

  // Mark read whenever there's something unread here.
  const unread = conversation.unread
  useEffect(() => {
    if (!unread) return
    api.markRead(conversation.id).then(onChange, () => {})
  }, [unread, conversation.id, onChange, page.data, live.length])

  const messages = mergeMessages(older, page.data?.messages ?? [], live)
  const before = olderBefore === undefined ? (page.data?.next_before ?? null) : olderBefore

  // Read receipt under the latest message when it's ours: "Seen" once they've read past it.
  const last = messages[messages.length - 1]
  const seenAt = conversation.other_last_read_at
  const receipt =
    last?.sender_id === me.id
      ? seenAt && new Date(seenAt).getTime() >= new Date(last.created_at).getTime()
        ? `Seen ${when(seenAt)}`
        : 'Sent'
      : null

  // Stay pinned to the newest message unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [messages.length])

  async function loadOlder() {
    if (!before) return
    try {
      const p = await api.messages(conversation.id, before)
      stickToBottom.current = false
      setOlder((o) => [...p.messages, ...o])
      setOlderBefore(p.next_before)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function send(e?: FormEvent) {
    e?.preventDefault()
    const body = draft.trim()
    if (!body || sending) return
    setSending(true)
    setError(null)
    try {
      addLive(await api.sendMessage(conversation.id, body))
      setDraft('')
      stickToBottom.current = true
      onChange()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSending(false)
    }
  }

  const name = conversation.other?.full_name ?? 'Unknown member'

  return (
    <section className="chat" aria-label={`Conversation with ${name}`}>
      <header className="chat-head">
        <button type="button" className="link back" onClick={onBack}>
          Back
        </button>
        <div>
          <div style={{ fontWeight: 600 }}>{name}</div>
          {conversation.other && (
            <div className="muted small">
              {roleLabel(conversation.other.role)}
              {online && ' · Online'}
            </div>
          )}
        </div>
      </header>

      <div
        className="chat-body"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {before && (
          <div style={{ textAlign: 'center' }}>
            <Button ghost size="small" onClick={loadOlder}>
              Load earlier messages
            </Button>
          </div>
        )}
        {page.error && <div className="error-text">{page.error}</div>}
        {page.data && messages.length === 0 && <div className="empty">No messages yet. Say hello!</div>}
        {messages.map((m, i) => {
          const mine = m.sender_id === me.id
          const prev = messages[i - 1]
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {newDay && <div className="chat-day">{formatDay(m.created_at)}</div>}
              <div className={`bubble ${mine ? 'mine' : ''}`} title={formatTime(m.created_at)}>
                {m.body}
                <span className="bubble-time">{formatTime(m.created_at)}</span>
              </div>
            </div>
          )
        })}
        {receipt && <div className="receipt">{receipt}</div>}
      </div>

      {error && <div className="error-text" style={{ margin: '0 20px' }}>{error}</div>}

      <form className="composer" onSubmit={send}>
        <textarea
          className="field"
          rows={1}
          maxLength={4000}
          placeholder={`Message ${name.split(' ')[0]}`}
          aria-label="Message"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <Button type="submit" primary disabled={sending || !draft.trim()}>
          Send
        </Button>
      </form>
    </section>
  )
}
