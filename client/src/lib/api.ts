import { getAccessToken } from './auth'
import type {
  AvailabilityBlock,
  Booking,
  BookingStatus,
  Conversation,
  ConversationSummary,
  MemberRole,
  Message,
  MessagePage,
  NewBooking,
  PledgeClass,
  Profile,
  Progress,
  Reschedule,
  UserAvailability,
} from './types'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export interface Api {
  me(): Promise<Profile>
  updateMe(body: { bio?: string }): Promise<Profile>
  classes(): Promise<PledgeClass[]>
  progress(pledgeId: string): Promise<Progress>
  profile(id: string): Promise<Profile>
  /** Active members, optionally only one role and class. */
  profiles(query: { role?: MemberRole; class_id?: number }): Promise<Profile[]>
  bookings(query?: { status?: BookingStatus[]; from?: string; to?: string }): Promise<Booking[]>
  createBooking(body: NewBooking): Promise<Booking>
  confirmBooking(id: string): Promise<Booking>
  declineBooking(id: string): Promise<Booking>
  cancelBooking(id: string): Promise<Booking>
  completeBooking(id: string): Promise<Booking>
  rescheduleBooking(id: string, body: Reschedule): Promise<Booking>
  myAvailability(from: string, to: string): Promise<AvailabilityBlock[]>
  userAvailability(id: string, from: string, to: string): Promise<UserAvailability>
  addAvailability(start: string, end: string): Promise<AvailabilityBlock>
  deleteAvailability(id: string): Promise<void>
  conversations(): Promise<ConversationSummary[]>
  /** Get or create the 1:1 conversation with another member. */
  startConversation(userId: string): Promise<Conversation>
  messages(conversationId: string, before?: string): Promise<MessagePage>
  sendMessage(conversationId: string, body: string): Promise<Message>
  markRead(conversationId: string): Promise<void>
}

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api'

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await getAccessToken()
  let res: Response
  try {
    res = await fetch(BASE + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'network_error', 'Can’t reach the server. Check your connection and try again.')
  }
  if (res.status === 204) return undefined as T
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    const err = json?.error ?? {}
    throw new ApiError(res.status, err.code ?? 'error', err.message ?? `Request failed (${res.status})`)
  }
  return json as T
}

function qs(params: Record<string, string | undefined>) {
  const entries = Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined)
  return entries.length ? '?' + new URLSearchParams(entries).toString() : ''
}

export const api: Api = {
  me: () => request('GET', '/profiles/me'),
  updateMe: (body) => request('PATCH', '/profiles/me', body),
  classes: () => request('GET', '/classes'),
  progress: (id) => request('GET', `/profiles/${id}/progress`),
  profile: (id) => request('GET', `/profiles/${id}`),
  profiles: (q) => request('GET', '/profiles' + qs({ role: q.role, class_id: q.class_id?.toString() })),
  bookings: (q = {}) => request('GET', '/bookings' + qs({ status: q.status?.join(','), from: q.from, to: q.to })),
  createBooking: (body) => request('POST', '/bookings', body),
  confirmBooking: (id) => request('POST', `/bookings/${id}/confirm`),
  declineBooking: (id) => request('POST', `/bookings/${id}/decline`),
  cancelBooking: (id) => request('POST', `/bookings/${id}/cancel`),
  completeBooking: (id) => request('POST', `/bookings/${id}/complete`),
  rescheduleBooking: (id, body) => request('POST', `/bookings/${id}/reschedule`, body),
  myAvailability: (from, to) => request('GET', '/availability/me' + qs({ from, to })),
  userAvailability: (id, from, to) => request('GET', `/availability/users/${id}` + qs({ from, to })),
  addAvailability: (start, end) => request('POST', '/availability', { start, end }),
  deleteAvailability: (id) => request('DELETE', `/availability/${id}`),
  conversations: () => request('GET', '/conversations'),
  startConversation: (userId) => request('POST', '/conversations', { user_id: userId }),
  messages: (cid, before) => request('GET', `/conversations/${cid}/messages` + qs({ before })),
  sendMessage: (cid, body) => request('POST', `/conversations/${cid}/messages`, { body }),
  markRead: async (cid) => {
    await request('POST', `/conversations/${cid}/read`)
  },
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
