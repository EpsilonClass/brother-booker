/**
 * In-memory stand-in for the API, used when Supabase isn't configured.
 * It follows the server's main rules (availability, overlaps, one booking per pair)
 * so the UI behaves the same way it will against the real backend.
 */
import type { Api } from './api'
import type {
  AvailabilityBlock,
  Booking,
  BookingStatus,
  MemberRole,
  Message,
  PledgeClass,
  Profile,
  Progress,
  ProgressStatus,
  TimeRange,
} from './types'
import { DAY, HOUR, MINUTE, overlaps, startOfDay } from './time'

const ROLE_KEY = 'bb-demo-role'

export function getDemoRole(): MemberRole | null {
  const r = sessionStorage.getItem(ROLE_KEY)
  return r === 'pledge' || r === 'brother' ? r : null
}

export function setDemoRole(role: MemberRole | null) {
  if (role) sessionStorage.setItem(ROLE_KEY, role)
  else sessionStorage.removeItem(ROLE_KEY)
}

// ---------------------------------------------------------------------------
// Seed data
// ---------------------------------------------------------------------------

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FIRST = [
  'Alex', 'Jordan', 'Priya', 'Marcus', 'Leah', 'Owen', 'Nina', 'Theo', 'Maya', 'Ethan', 'Sofia', 'Ravi',
  'Chloe', 'Daniel', 'Iris', 'Lucas', 'Hana', 'Miles', 'Ava', 'Noah', 'Zara', 'Felix', 'Grace', 'Isaac',
  'Jade', 'Kai', 'Lena', 'Mateo', 'Nora', 'Omar', 'Paige', 'Quinn', 'Rosa', 'Sam', 'Tara', 'Victor',
  'Wes', 'Yuki', 'Ben', 'Clara', 'Dev', 'Elle', 'Finn', 'Gia', 'Hugo', 'Ines',
]
const LAST = [
  'Chen', 'Park', 'Patel', 'Reyes', 'Kim', 'Novak', 'Okafor', 'Silva', 'Nguyen', 'Brooks', 'Haddad', 'Iyer',
  'Larsen', 'Moreau', 'Tanaka', 'Walsh', 'Cohen', 'Diaz', 'Ferro', 'Gupta', 'Hale', 'Jensen', 'Khan', 'Lopez',
  'Murphy', 'Ortiz', 'Price', 'Rossi', 'Shah', 'Torres', 'Usman', 'Vance', 'Weber', 'Young', 'Zhang', 'Ali',
]
const BIOS = [
  'CS + design. Ask me about compilers or climbing.',
  'Co-op at a robotics startup last spring. Big into coffee.',
  'DS major, runs the Tuesday tech talks.',
  'Building a synth in my spare time. Happy to chat about anything.',
  '',
]
const LOCATIONS = ['Curry Student Center', 'Snell Library, 2nd floor', 'ISEC atrium', 'Zoom', 'West Village H lobby']

const classes: PledgeClass[] = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map((name, i) => ({
  id: i + 1,
  name,
  seq: i + 1,
}))

interface Store {
  me: Profile
  people: Profile[]
  bookings: Omit<Booking, 'pledge' | 'brother'>[]
  blocks: (AvailabilityBlock & { user_id: string })[]
  exemptions: { pledge_id: string; brother_id: string; reason: string }[]
  convs: {
    id: string
    user_a: string
    user_b: string
    last_message_at: string | null
    my_last_read: string | null
    /** When the other person last read the conversation. */
    their_read: string | null
    /** A read that "happens" a few seconds after we send, so receipts can be seen in the demo. */
    their_read_later: string | null
  }[]
  messages: Message[]
}

let store: Store | null = null
let nextId = 1
const id = (p: string) => `${p}-${(nextId++).toString(16).padStart(8, '0')}`

function iso(d: Date | number) {
  return new Date(d).toISOString()
}

/**
 * A time `hoursAhead` from now (negative for the past), rounded to the half hour and kept
 * between 10 AM and 8 PM local, so the demo never shows interviews at 1 AM when it is
 * opened late at night.
 */
function soon(hoursAhead: number) {
  const t = Math.ceil((Date.now() + hoursAhead * HOUR) / (30 * MINUTE)) * 30 * MINUTE
  const d = new Date(t)
  const h = d.getHours()
  if (h >= 10 && h < 20) return t
  const past = hoursAhead < 0
  if (h >= 20 && !past) d.setDate(d.getDate() + 1)
  if (h < 10 && past) d.setDate(d.getDate() - 1)
  // Spread moved times across 10 AM to 8 PM instead of stacking them all at 10.
  const spread = Math.floor(((hoursAhead % 20) + 20) % 20) % 10
  d.setHours(10 + spread, spread % 2 ? 30 : 0, 0, 0)
  return d.getTime()
}

// Optional, git-ignored file of real names per class: { "Gamma": ["A B", ...], "Delta": [...] }.
// Missing file or class = generated names. Never commit it.
const roster: Record<string, string[]> =
  Object.values(import.meta.glob<Record<string, string[]>>('./roster.local.json', { eager: true, import: 'default' }))[0] ?? {}

function build(role: MemberRole): Store {
  const rand = rng(20261205)
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]
  const used = new Set<string>()
  const taken = new Map<number, number>()
  const person = (class_id: number, r: MemberRole): Profile => {
    const n = taken.get(class_id) ?? 0
    taken.set(class_id, n + 1)
    let name = roster[classes[class_id - 1].name]?.[n] ?? ''
    if (!name) {
      do name = `${pick(FIRST)} ${pick(LAST)}`
      while (used.has(name))
    }
    used.add(name)
    const slug = name.toLowerCase().replace(/[^a-z]+/g, '.')
    return {
      id: id('u'),
      email: `${slug}@northeastern.edu`,
      full_name: name,
      class_id,
      role: r,
      is_admin: false,
      active: true,
      bio: pick(BIOS),
      avatar_path: null,
    }
  }

  const sizes = [6, 8, 9, 11].map((n, i) => roster[classes[i].name]?.length || n) // Alpha..Delta brothers
  const brothers = sizes.flatMap((n, i) => Array.from({ length: n }, () => person(i + 1, 'brother')))
  const pledges = Array.from({ length: Math.max(12, roster.Epsilon?.length ?? 0) }, () => person(5, 'pledge'))
  brothers[0].is_admin = true
  const people = [...brothers, ...pledges]
  // The brother view is a Delta brother (the class directly above the Epsilon pledges).
  const me = role === 'pledge' ? pledges[0] : brothers.filter((b) => b.class_id === 4)[3]

  // Availability: a few evening or afternoon blocks per brother over the next two weeks.
  const blocks: Store['blocks'] = []
  const today = startOfDay(new Date())
  for (const b of brothers) {
    for (let d = 0; d < 14; d++) {
      if (rand() < 0.55 && b !== me) continue
      if (b === me && ![0, 1, 2, 4, 7, 8, 10].includes(d)) continue
      const startHour = pick([12, 13, 15, 17, 18, 19, 20])
      const length = pick([1.5, 2, 2.5, 3])
      const start = today.getTime() + d * DAY + startHour * HOUR
      const end = Math.min(start + length * HOUR, today.getTime() + d * DAY + 24 * HOUR)
      if (end <= Date.now()) continue
      blocks.push({ id: id('a'), user_id: b.id, period: { start: iso(start), end: iso(end) } })
    }
  }

  const bookings: Store['bookings'] = []
  const book = (pledge: Profile, brother: Profile, start: number, status: BookingStatus, minutes = 30) => {
    const slot = { start: iso(start), end: iso(start + minutes * MINUTE) }
    bookings.push({
      id: id('b'),
      pledge_id: pledge.id,
      brother_id: brother.id,
      slot,
      location: pick(LOCATIONS),
      status,
      rescheduled_from: null,
      created_at: iso(start - 3 * DAY),
      responded_at: status === 'pending' ? null : iso(start - 2 * DAY),
    })
    // Make sure upcoming interviews sit inside the brother's availability.
    if (start > Date.now() && !blocks.some((k) => k.user_id === brother.id && overlaps(k.period, slot))) {
      blocks.push({
        id: id('a'),
        user_id: brother.id,
        period: { start: iso(start - 30 * MINUTE), end: iso(start + 90 * MINUTE) },
      })
    }
  }
  const exemptions: Store['exemptions'] = []

  if (role === 'pledge') {
    // The pledge is Epsilon, so the class directly above is Delta (the 11 newest brothers).
    // Delta is mid-way through (3 done, 1 exempt, 2 confirmed, 1 waiting, 4 to book), so
    // Gamma, the class above that, is still locked. Alpha and Beta are never shown.
    const delta = [...brothers.filter((b) => b.class_id === 4)].sort(() => rand() - 0.5)
    delta.slice(0, 3).forEach((b, i) => book(me, b, soon(-(i + 1) * 41), 'completed'))
    exemptions.push({ pledge_id: me.id, brother_id: delta[3].id, reason: 'Roommates' })
    book(me, delta[4], soon(40), 'confirmed')
    book(me, delta[5], soon(64), 'confirmed', 45)
    book(me, delta[6], soon(90), 'pending')
    book(me, delta[7], soon(-48), 'declined')
  } else {
    pledges.slice(0, 6).forEach((p, i) => book(p, me, soon(-(i + 1) * 50), 'completed'))
    book(pledges[6], me, soon(2.6), 'confirmed')
    book(pledges[7], me, soon(27.5), 'confirmed')
    book(pledges[8], me, soon(49), 'pending')
    book(pledges[9], me, soon(52), 'pending', 45)
    book(pledges[10], me, soon(76), 'pending')
  }

  // A few conversations with the people the demo user is meeting soon.
  const convs: Store['convs'] = []
  const messages: Message[] = []
  type Line = [mine: boolean, body: string, minutesAgo: number]
  const chat = (other: Profile, lines: Line[], read: boolean, theyReadMinutesAgo?: number) => {
    const cid = id('c')
    for (const [mine, body, ago] of lines) {
      messages.push({
        id: id('m'),
        conversation_id: cid,
        sender_id: mine ? me.id : other.id,
        body,
        created_at: iso(Date.now() - ago * MINUTE),
      })
    }
    const last = iso(Date.now() - lines[lines.length - 1][2] * MINUTE)
    // By default they've read up to their own latest message.
    const theirLast = [...lines].reverse().find((l) => !l[0])
    const theyRead = theyReadMinutesAgo ?? theirLast?.[2]
    convs.push({
      id: cid,
      user_a: me.id,
      user_b: other.id,
      last_message_at: last,
      my_last_read: read ? last : null,
      their_read: theyRead === undefined ? null : iso(Date.now() - theyRead * MINUTE),
      their_read_later: null,
    })
  }
  const otherIn = (b: Store['bookings'][number]) =>
    people.find((p) => p.id === (role === 'pledge' ? b.brother_id : b.pledge_id))!
  const [a, b, c] = bookings.filter((x) => x.status === 'confirmed' || x.status === 'pending').map(otherIn)
  if (role === 'pledge') {
    chat(a, [
      [true, 'Hi! Looking forward to our interview. Is the location still good for you?', 180],
      [false, 'Yep, see you there. Bring any questions you have about the chapter!', 95],
      [false, 'Feel free to grab a coffee on the way, no rush.', 94],
    ], false)
    chat(c, [[true, 'Hi, I just sent a request for later this week. Let me know if another time works better.', 600]], true, 550)
    chat(b, [
      [false, 'Hey, I might be a few minutes late on our day, sorry in advance.', 2900],
      [true, 'No worries at all, thanks for the heads up!', 2880],
    ], true)
  } else {
    chat(a, [
      [false, 'Hi! Just confirming our interview. Should I meet you at the entrance?', 120],
      [true, 'Yes, I will be right by the entrance.', 110],
      [false, 'Great, thank you!', 64],
    ], false)
    chat(c, [[false, 'Hello! I requested a time this week, hope that works for you.', 400]], false)
    chat(b, [
      [true, 'Thanks for booking. See you soon!', 3000],
      [false, 'Thank you, see you then!', 2950],
    ], true)
  }

  return { me, people, bookings, blocks, exemptions, convs, messages }
}

function db(): Store {
  const role = getDemoRole() ?? 'pledge'
  if (!store || store.me.role !== role) store = build(role)
  return store
}

// ---------------------------------------------------------------------------
// Fake endpoints
// ---------------------------------------------------------------------------

const wait = <T,>(value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), 120))

const fail = (message: string): Promise<never> =>
  new Promise((_, reject) => setTimeout(() => reject(new Error(message)), 120))

const ACTIVE: BookingStatus[] = ['pending', 'confirmed']

function summary(p: Profile | undefined) {
  return p ? { id: p.id, full_name: p.full_name, avatar_path: p.avatar_path, class_id: p.class_id } : null
}

function present(b: Store['bookings'][number]): Booking {
  const s = db()
  return {
    ...b,
    pledge: summary(s.people.find((p) => p.id === b.pledge_id)),
    brother: summary(s.people.find((p) => p.id === b.brother_id)),
  }
}

function checkSlot(s: Store, slot: TimeRange, people: string[], brotherId: string | null, ignore?: string) {
  const start = new Date(slot.start).getTime()
  const end = new Date(slot.end).getTime()
  if (start >= end) return 'start must be before end'
  if (end - start > 4 * HOUR) return 'Interviews can be at most 4 hours'
  if (start <= Date.now()) return 'Interview must start in the future'
  if (
    brotherId &&
    !s.blocks.some(
      (k) => k.user_id === brotherId && new Date(k.period.start).getTime() <= start && new Date(k.period.end).getTime() >= end,
    )
  ) {
    return 'That time is outside the brother’s availability'
  }
  const clash = s.bookings.some(
    (b) =>
      b.id !== ignore &&
      ACTIVE.includes(b.status) &&
      (people.includes(b.pledge_id) || people.includes(b.brother_id)) &&
      b.slot &&
      overlaps(b.slot, slot),
  )
  return clash ? 'That time overlaps another interview' : null
}

function transition(bookingId: string, from: BookingStatus[], to: BookingStatus) {
  const b = db().bookings.find((x) => x.id === bookingId)
  if (!b) return fail('Booking not found')
  if (!from.includes(b.status)) return fail(`Booking can only be ${to} from status: ${from.join(', ')}`)
  b.status = to
  if (to === 'confirmed' || to === 'declined') b.responded_at = iso(Date.now())
  return wait(present(b))
}

export const demoApi: Api = {
  me: () => wait(db().me),

  updateMe: (body) => {
    Object.assign(db().me, body)
    return wait(db().me)
  },

  classes: () => wait(classes),

  profile: (pid) => {
    const p = db().people.find((x) => x.id === pid)
    return p ? wait(p) : fail('Member not found')
  },

  profiles: (q) =>
    wait(
      db()
        .people.filter((p) => p.active && (!q.role || p.role === q.role) && (q.class_id === undefined || p.class_id === q.class_id))
        .sort((a, b) => a.full_name.localeCompare(b.full_name)),
    ),

  progress: (pledgeId) => {
    const s = db()
    const rank: Record<string, number> = { completed: 3, confirmed: 2, pending: 1 }
    const items = s.people
      .filter((p) => p.role === 'brother' && p.active)
      .sort((a, b) => a.full_name.localeCompare(b.full_name))
      .map((brother) => {
        const exemption = s.exemptions.find((e) => e.pledge_id === pledgeId && e.brother_id === brother.id)
        const best = s.bookings
          .filter((b) => b.pledge_id === pledgeId && b.brother_id === brother.id && b.status in rank)
          .sort((x, y) => rank[y.status] - rank[x.status])[0]
        const status: ProgressStatus =
          best?.status === 'completed'
            ? 'completed'
            : exemption
              ? 'exempt'
              : ((best?.status as ProgressStatus | undefined) ?? 'not_started')
        return {
          brother: summary(brother)!,
          status,
          booking_id: best?.id ?? null,
          exemption_reason: exemption?.reason ?? null,
        }
      })
    const done = items.filter((i) => i.status === 'completed' || i.status === 'exempt').length
    return wait<Progress>({ total: items.length, done, remaining: items.length - done, items })
  },

  bookings: (q = {}) => {
    const s = db()
    const rows = s.bookings
      .filter((b) => b.pledge_id === s.me.id || b.brother_id === s.me.id)
      .filter((b) => !q.status || q.status.includes(b.status))
      .filter((b) => !b.slot || ((!q.from || b.slot.end > q.from) && (!q.to || b.slot.start < q.to)))
      .sort((a, b) => (a.slot?.start ?? '').localeCompare(b.slot?.start ?? ''))
    return wait(rows.map(present))
  },

  createBooking: (body) => {
    const s = db()
    if (s.me.role !== 'pledge') return fail('Only pledges can do this')
    const prior = s.bookings.find(
      (b) =>
        b.pledge_id === s.me.id && b.brother_id === body.brother_id && [...ACTIVE, 'completed'].includes(b.status),
    )
    if (prior) {
      return fail(
        prior.status === 'completed'
          ? 'You have already interviewed this brother'
          : 'You already have an open booking with this brother — reschedule it instead',
      )
    }
    if (s.exemptions.some((e) => e.pledge_id === s.me.id && e.brother_id === body.brother_id)) {
      return fail('You are exempt from interviewing this brother')
    }
    const slot = { start: body.start, end: body.end }
    const problem = checkSlot(s, slot, [s.me.id, body.brother_id], body.brother_id)
    if (problem) return fail(problem)
    const row = {
      id: id('b'),
      pledge_id: s.me.id,
      brother_id: body.brother_id,
      slot,
      location: body.location,
      status: 'pending' as const,
      rescheduled_from: null,
      created_at: iso(Date.now()),
      responded_at: null,
    }
    s.bookings.push(row)
    return wait(present(row))
  },

  confirmBooking: (bid) => transition(bid, ['pending'], 'confirmed'),
  declineBooking: (bid) => transition(bid, ['pending'], 'declined'),
  cancelBooking: (bid) => transition(bid, ACTIVE, 'cancelled'),
  completeBooking: (bid) => {
    const b = db().bookings.find((x) => x.id === bid)
    if (b?.slot && new Date(b.slot.start).getTime() > Date.now()) return fail('This interview hasn’t started yet')
    return transition(bid, ['confirmed'], 'completed')
  },

  rescheduleBooking: (bid, body) => {
    const s = db()
    const old = s.bookings.find((b) => b.id === bid)
    if (!old) return fail('Booking not found')
    if (!ACTIVE.includes(old.status)) return fail(`Cannot reschedule a ${old.status} booking`)
    const byBrother = s.me.id === old.brother_id
    const slot = { start: body.start, end: body.end }
    const problem = checkSlot(s, slot, [old.pledge_id, old.brother_id], byBrother ? null : old.brother_id, old.id)
    if (problem) return fail(problem)
    old.status = 'cancelled'
    const row = {
      ...old,
      id: id('b'),
      slot,
      location: body.location ?? old.location,
      status: (byBrother ? 'confirmed' : 'pending') as BookingStatus,
      rescheduled_from: old.id,
      created_at: iso(Date.now()),
      responded_at: byBrother ? iso(Date.now()) : null,
    }
    s.bookings.push(row)
    return wait(present(row))
  },

  myAvailability: (from, to) => {
    const s = db()
    return wait(s.blocks.filter((k) => k.user_id === s.me.id && overlaps(k.period, { start: from, end: to })))
  },

  userAvailability: (uid, from, to) => {
    const s = db()
    const win = { start: from, end: to }
    return wait({
      blocks: s.blocks.filter((k) => k.user_id === uid && overlaps(k.period, win)),
      busy: s.bookings
        .filter((b) => (b.brother_id === uid || b.pledge_id === uid) && ACTIVE.includes(b.status) && b.slot)
        .map((b) => b.slot!)
        .filter((r) => overlaps(r, win)),
    })
  },

  addAvailability: (start, end) => {
    const s = db()
    const period = { start, end }
    if (new Date(end).getTime() <= Date.now()) return fail('Availability must be in the future')
    if (s.blocks.some((k) => k.user_id === s.me.id && overlaps(k.period, period))) {
      return fail('That time overlaps an existing entry')
    }
    const row = { id: id('a'), user_id: s.me.id, period }
    s.blocks.push(row)
    return wait(row)
  },

  deleteAvailability: (aid) => {
    const s = db()
    const i = s.blocks.findIndex((k) => k.id === aid && k.user_id === s.me.id)
    if (i < 0) return fail('Availability block not found')
    s.blocks.splice(i, 1)
    return wait(undefined)
  },

  conversations: () => {
    const s = db()
    return wait(
      [...s.convs]
        .sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''))
        .map((c) => {
          const o = s.people.find((p) => p.id === (c.user_a === s.me.id ? c.user_b : c.user_a))
          return {
            id: c.id,
            unread: !!c.last_message_at && (!c.my_last_read || c.last_message_at > c.my_last_read),
            other_last_read_at:
              c.their_read_later && c.their_read_later <= iso(Date.now()) ? c.their_read_later : c.their_read,
            last_message_at: c.last_message_at,
            other: o ? { id: o.id, full_name: o.full_name, role: o.role } : null,
          }
        }),
    )
  },

  startConversation: (userId) => {
    const s = db()
    if (userId === s.me.id) return fail('You cannot message yourself')
    if (!s.people.some((p) => p.id === userId)) return fail('Member not found')
    let c = s.convs.find((x) => x.user_a === userId || x.user_b === userId)
    if (!c) {
      c = { id: id('c'), user_a: s.me.id, user_b: userId, last_message_at: null, my_last_read: null, their_read: null, their_read_later: null }
      s.convs.push(c)
    }
    return wait({ id: c.id, user_a: c.user_a, user_b: c.user_b, last_message_at: c.last_message_at })
  },

  messages: (cid, before) => {
    const s = db()
    if (!s.convs.some((c) => c.id === cid)) return fail('Conversation not found')
    const all = s.messages
      .filter((m) => m.conversation_id === cid && (!before || m.created_at < before))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
    const page = all.slice(-50)
    return wait({ messages: page, next_before: all.length > 50 ? page[0].created_at : null })
  },

  sendMessage: (cid, body) => {
    const s = db()
    const c = s.convs.find((x) => x.id === cid)
    if (!c) return fail('Conversation not found')
    const text = body.trim()
    if (!text) return fail('Message is empty')
    const m: Message = { id: id('m'), conversation_id: cid, sender_id: s.me.id, body: text, created_at: iso(Date.now()) }
    s.messages.push(m)
    c.last_message_at = m.created_at
    c.my_last_read = m.created_at
    // Pretend the other person reads it a few seconds later.
    if (c.their_read_later && c.their_read_later <= m.created_at) c.their_read = c.their_read_later
    c.their_read_later = iso(Date.now() + 6000)
    return wait(m)
  },

  markRead: (cid) => {
    const c = db().convs.find((x) => x.id === cid)
    if (!c) return fail('Conversation not found')
    c.my_last_read = iso(Date.now())
    return wait(undefined)
  },
}
