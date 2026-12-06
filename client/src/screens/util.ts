import type { Booking, MemberRole } from '../lib/types'

export const roleLabel = (r: MemberRole) => (r === 'pledge' ? 'Pledge' : 'Brother')

export function initials(name: string) {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

/** The booking the LCD should count down to: the soonest confirmed one, else the soonest pending one. */
export function pickNext(bookings: Booking[], now: number) {
  const upcoming = bookings
    .filter((b) => b.slot && new Date(b.slot.end).getTime() > now)
    .sort((a, b) => a.slot!.start.localeCompare(b.slot!.start))
  return upcoming.find((b) => b.status === 'confirmed') ?? upcoming.find((b) => b.status === 'pending') ?? null
}
