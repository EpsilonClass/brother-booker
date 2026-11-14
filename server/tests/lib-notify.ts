import { describe, expect, it } from 'vitest'
import { notifyBooking, revokeActionTokens } from '../src/lib/notify.js'
import { createMember, insertActionToken, insertBooking, must, printedMail, service, slot } from './helpers/db.js'

/** A real booking row (as PostgREST returns it) between a fresh pledge and brother. */
async function setup() {
  const pledge = await createMember()
  const brother = await createMember({ role: 'brother' })
  const b = await insertBooking(pledge.id, brother.id, slot(2, 10))
  const booking = await must(service.from('bookings').select('*').eq('id', b.id).single())
  return { pledge, brother, booking: booking as Parameters<typeof notifyBooking>[1] }
}

/** The single email printed to `email` (mail is disabled in tests, so sendMail prints it). */
async function mailTo(email: string) {
  const mails = (await printedMail()).filter((m) => m.includes(`to=${email} `))
  expect(mails, `exactly one email to ${email}`).toHaveLength(1)
  return mails[0]
}

describe('notifyBooking', () => {
  it('booking_confirmed: tells the pledge, with the time in the app timezone', async () => {
    const { pledge, brother, booking } = await setup()
    await notifyBooking('booking_confirmed', booking, brother.id)
    const mail = await mailTo(pledge.email)
    expect(mail).toContain(`subject="${brother.full_name} confirmed your interview"`)
    expect(mail).toContain('Where: Library')
    expect(mail).toContain(`http://app.test/bookings/${booking.id}`)
    expect(mail).toMatch(/When: \w+day, \w+ \d+, \d{4} at \d+:\d\d\s[AP]M – \d+:\d\d\s[AP]M/)
  })

  it('booking_declined: tells the pledge', async () => {
    const { pledge, brother, booking } = await setup()
    await notifyBooking('booking_declined', booking, brother.id)
    expect(await mailTo(pledge.email)).toContain(`subject="${brother.full_name} declined your interview request"`)
  })

  it.each(['pledge', 'brother', 'admin'] as const)('booking_cancelled by the %s: tells the other side', async (who) => {
    const { pledge, brother, booking } = await setup()
    const admin = who === 'admin' ? await createMember({ role: 'brother', admin: true }) : null
    const actor = who === 'pledge' ? pledge : who === 'brother' ? brother : admin!
    await notifyBooking('booking_cancelled', booking, actor.id)

    const recipient = who === 'pledge' ? brother : pledge
    const mail = await mailTo(recipient.email)
    expect(mail).toContain('subject="Interview cancelled"')
    expect(mail).toContain(who === 'admin' ? 'An admin cancelled' : `${actor.full_name} cancelled`)
  })

  it('booking_rescheduled by the brother: tells the pledge, no action links', async () => {
    const { pledge, brother, booking } = await setup()
    await notifyBooking('booking_rescheduled', booking, brother.id)
    const mail = await mailTo(pledge.email)
    expect(mail).toContain(`subject="${brother.full_name} rescheduled your interview"`)
    expect(mail).not.toContain('/actions/')
    expect(await must(service.from('action_tokens').select('action').eq('booking_id', booking.id))).toEqual([])
  })

  // MISMATCH: notify.ts stores action 'confirm', but action_tokens only allows 'accept' | 'decline'.
  // The insert fails, and the error is swallowed, so the brother is never emailed.
  it('booking_requested: emails the brother confirm/decline links backed by stored tokens', async () => {
    const { brother, pledge, booking } = await setup()
    await notifyBooking('booking_requested', booking, pledge.id)

    const tokens = await must(service.from('action_tokens').select('action, expires_at').eq('booking_id', booking.id))
    expect(tokens).toHaveLength(2)
    const mail = await mailTo(brother.email)
    expect(mail).toContain(`subject="${pledge.full_name} requested an interview"`)
    expect(mail).toMatch(/Confirm: http:\/\/app\.test\/actions\/\S+/)
    expect(mail).toMatch(/Decline: http:\/\/app\.test\/actions\/\S+/)
  })

  // MISMATCH: notify.ts logs kind 'booking_confirmed', but email_log only allows
  // 'request', 'confirmation', 'decline', 'cancel', 'reminder_day', 'reminder_hour'.
  it('records each sent email in email_log', async () => {
    const { pledge, brother, booking } = await setup()
    await notifyBooking('booking_confirmed', booking, brother.id)
    const log = await must(service.from('email_log').select('recipient_id').eq('booking_id', booking.id))
    expect(log).toEqual([{ recipient_id: pledge.id }])
  })

  it('never throws, even for a booking whose people cannot be found', async () => {
    const { booking } = await setup()
    const ghost = { ...booking, pledge_id: '00000000-0000-4000-8000-000000000000' }
    await expect(notifyBooking('booking_confirmed', ghost, booking.brother_id)).resolves.toBeUndefined()
  })

  it('falls back to the raw slot text when it cannot be parsed', async () => {
    const { pledge, brother, booking } = await setup()
    await notifyBooking('booking_confirmed', { ...booking, slot: 'sometime' }, brother.id)
    expect(await mailTo(pledge.email)).toContain('When: sometime')
  })
})

describe('revokeActionTokens', () => {
  it('marks every unused token for the booking as used and leaves used ones alone', async () => {
    const { booking } = await setup()
    await insertActionToken(booking.id, 'decline')
    await insertActionToken(booking.id, 'decline')
    await insertActionToken(booking.id, 'decline', { used: true })
    const before = await must(service.from('action_tokens').select('used_at').eq('booking_id', booking.id).not('used_at', 'is', null))

    await revokeActionTokens(booking.id)

    const rows = (await must(service.from('action_tokens').select('used_at').eq('booking_id', booking.id))) as { used_at: string | null }[]
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.used_at !== null)).toBe(true)
    expect(rows.map((r) => r.used_at)).toContain((before as { used_at: string }[])[0].used_at)
  })
})
