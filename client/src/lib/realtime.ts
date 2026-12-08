import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { useNow } from '../app/hooks'
import { supabase } from './supabase'
import type { ConversationRead, Message } from './types'

/**
 * Live updates over Supabase Realtime. All channels are private: the database
 * triggers in the messaging migrations broadcast to them, and RLS on
 * `realtime.messages` decides who may join.
 *
 *   user:<id>          every new message in any of my conversations (inbox)
 *   conversation:<id>  new messages and read receipts for one conversation
 *   online             Presence, one key per browser tab (see useOnlineMembers)
 *
 * In demo mode there is no Supabase client and every hook is a no-op.
 */

/** `realtime.broadcast_changes` wraps the row like this. */
interface ChangePayload<T> {
  record: T
}

/** A ref that always holds the latest value, for callbacks bound once per subscribe. */
function useLatest<T>(value: T) {
  const ref = useRef(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  return ref
}

/**
 * Join a private channel for as long as the component is mounted. `setup` adds
 * listeners before subscribing; `onJoin` runs on every (re)subscribe, which is
 * the place to refetch anything that may have been missed while disconnected.
 */
function usePrivateChannel(
  topic: string | null,
  setup: (channel: RealtimeChannel) => void,
  onJoin?: (channel: RealtimeChannel) => void,
  presenceKey?: string,
) {
  const setupRef = useLatest(setup)
  const joinRef = useLatest(onJoin)

  useEffect(() => {
    if (!supabase || !topic) return
    const client = supabase
    let channel: RealtimeChannel | null = null
    let live = true

    // Private channels authorize with the user's JWT, so make sure it's set first.
    void client.realtime.setAuth().then(() => {
      if (!live) return
      channel = client.channel(topic, {
        config: { private: true, ...(presenceKey ? { presence: { key: presenceKey } } : {}) },
      })
      setupRef.current(channel)
      channel.subscribe((status, err) => {
        if (status === 'SUBSCRIBED') joinRef.current?.(channel!)
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          // supabase-js retries on its own; this is just for visibility.
          console.warn(`realtime ${topic}: ${status}`, err)
        }
      })
    })

    return () => {
      live = false
      if (channel) void client.removeChannel(channel)
    }
  }, [topic, presenceKey, setupRef, joinRef])
}

/** Calls `onMessage` for every new message in any of the user's conversations. */
export function useInbox(userId: string, onMessage: (m: Message) => void, onResync?: () => void) {
  const on = useLatest(onMessage)
  usePrivateChannel(
    `user:${userId}`,
    (ch) =>
      ch.on('broadcast', { event: 'message' }, ({ payload }) => on.current((payload as ChangePayload<Message>).record)),
    () => onResync?.(),
  )
}

/** New messages and read receipts for one conversation. */
export function useConversationChannel(
  conversationId: string,
  handlers: {
    onMessage: (m: Message) => void
    onRead?: (r: ConversationRead) => void
    /** Called on every (re)subscribe so the caller can catch up on anything missed. */
    onResync?: () => void
  },
) {
  const h = useLatest(handlers)
  usePrivateChannel(
    `conversation:${conversationId}`,
    (ch) =>
      ch
        .on('broadcast', { event: 'message' }, ({ payload }) =>
          h.current.onMessage((payload as ChangePayload<Message>).record),
        )
        .on('broadcast', { event: 'read' }, ({ payload }) =>
          h.current.onRead?.((payload as ChangePayload<ConversationRead>).record),
        ),
    () => h.current.onResync?.(),
  )
}

// Online status: every open tab joins Presence under its own key and re-tracks on a
// heartbeat while visible. Each re-track gets a new presence_ref, so a ref that stops
// changing means that tab went quiet (hidden, asleep, or a dead socket the server
// hasn't noticed yet). Staleness is measured with our own clock, so clock skew
// between devices doesn't matter.
const SESSION_KEY = crypto.randomUUID()
const HEARTBEAT_MS = 30_000
/** Two missed beats plus slack. */
const STALE_MS = 75_000

interface PresenceMeta {
  user_id: string
  online_at: string
}

/**
 * Announce this tab as online and return the ids of members with a live tab.
 * A user with several tabs or devices counts once.
 */
export function useOnlineMembers(userId: string): ReadonlySet<string> {
  const [sessions, setSessions] = useState<{ userId: string; seenAt: number }[]>([])
  const seenAt = useRef(new Map<string, number>()) // presence_ref -> when we first saw it
  const channelRef = useRef<RealtimeChannel | null>(null)
  const onlineAt = useRef<string | null>(null)
  const now = useNow(HEARTBEAT_MS / 2)

  const beat = useLatest(() => {
    const ch = channelRef.current
    if (!ch || ch.state !== 'joined' || document.visibilityState !== 'visible') return
    onlineAt.current ??= new Date().toISOString()
    void ch.track({ user_id: userId, online_at: onlineAt.current } satisfies PresenceMeta)
  })

  usePrivateChannel(
    'online',
    (ch) => {
      channelRef.current = ch
      ch.on('presence', { event: 'sync' }, () => {
        const next = new Map<string, number>()
        const list: { userId: string; seenAt: number }[] = []
        for (const metas of Object.values(ch.presenceState<PresenceMeta>())) {
          for (const m of metas) {
            const t = seenAt.current.get(m.presence_ref) ?? Date.now()
            next.set(m.presence_ref, t)
            list.push({ userId: m.user_id, seenAt: t })
          }
        }
        seenAt.current = next
        setSessions(list)
      })
    },
    () => beat.current(),
    SESSION_KEY,
  )

  // Heartbeat while visible; beat right away on coming back to the tab or the network.
  useEffect(() => {
    const tick = () => beat.current()
    const t = setInterval(tick, HEARTBEAT_MS)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('online', tick)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('online', tick)
    }
  }, [beat])

  return useMemo(
    () => new Set(sessions.filter((s) => now - s.seenAt < STALE_MS).map((s) => s.userId)),
    [sessions, now],
  )
}
