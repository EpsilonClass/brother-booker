import type { MemberRole } from '../lib/types'

export const roleLabel = (r: MemberRole) => (r === 'pledge' ? 'Pledge' : 'Brother')

/** "10/25 at 6:00 PM" */
export function shortWhen(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${d.getMonth() + 1}/${d.getDate()} at ${time}`
}
