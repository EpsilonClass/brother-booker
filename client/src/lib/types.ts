/** Shapes returned by the Hono API in `server/src/routes`. Keep in sync with the server. */

export type MemberRole = 'pledge' | 'brother'

export type BookingStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'expired' | 'completed'

/** Where a pledge stands with one brother (GET /profiles/:id/progress). */
export type ProgressStatus = 'not_started' | 'pending' | 'confirmed' | 'completed' | 'exempt'

export interface TimeRange {
  start: string
  end: string
}

export interface PledgeClass {
  id: number
  name: string
  seq: number
}

export interface Profile {
  id: string
  email: string
  full_name: string
  class_id: number
  role: MemberRole
  is_admin: boolean
  active: boolean
  bio: string
  avatar_path: string | null
}

export interface PersonSummary {
  id: string
  full_name: string
  avatar_path: string | null
  class_id: number
}

export interface Booking {
  id: string
  pledge_id: string
  brother_id: string
  slot: TimeRange | null
  location: string
  status: BookingStatus
  rescheduled_from: string | null
  created_at: string
  responded_at: string | null
  pledge: PersonSummary | null
  brother: PersonSummary | null
}

export interface ProgressItem {
  brother: PersonSummary
  status: ProgressStatus
  booking_id: string | null
  exemption_reason: string | null
}

export interface Progress {
  total: number
  done: number
  remaining: number
  items: ProgressItem[]
}

export interface AvailabilityBlock {
  id: string
  user_id?: string
  period: TimeRange
}

export interface UserAvailability {
  blocks: { id: string; period: TimeRange }[]
  busy: TimeRange[]
}

export interface ConversationSummary {
  id: string
  unread: boolean
  last_message_at: string | null
  /** How far the other person has read; null if they haven't opened it. Drives "Seen". */
  other_last_read_at: string | null
  other: { id: string; full_name: string; role: MemberRole } | null
}

export interface Conversation {
  id: string
  user_a: string
  user_b: string
  last_message_at: string | null
}

export interface Message {
  id: string
  conversation_id: string
  sender_id: string
  body: string
  created_at: string
}

/** A participant's read position, as broadcast on `conversation:<id>`. */
export interface ConversationRead {
  conversation_id: string
  user_id: string
  last_read_at: string
}

export interface MessagePage {
  /** Oldest to newest. */
  messages: Message[]
  /** Pass as `before` to load the page before this one; null when there is nothing older. */
  next_before: string | null
}

export interface NewBooking {
  brother_id: string
  start: string
  end: string
  location: string
}

export interface Reschedule {
  start: string
  end: string
  location?: string
}
