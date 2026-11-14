import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ids, makeBooking, pgRange } from './helpers/fixtures.js'
import { admin, resetSupabase } from './helpers/supabase.js'

vi.mock('../src/lib/supabase.js', async () => (await import('./helpers/supabase.js')).supabaseModule)
vi.mock('../src/lib/mailjet.js', () => ({ sendMail: vi.fn(), mailEnabled: false }))

const { notifyBooking, revokeActionTokens } = await import('../src/lib/notify.js')
const { sendMail } = await import('../src/lib/mailjet.js')
const { hashToken } = await import('../src/lib/tokens.js')

const pledge = { id: ids.pledge, email: 'pledge@example.com', full_name: 'Pat Pledge' }
const brother = { id: ids.brother, email: 'brother@example.com', full_name: 'Bob Brother' }
const booking = makeBooking({ slot: pgRange('2026-11-13 15:00:00+00', '2026-11-13 16:00:00+00') })

const sent = () => vi.mocked(sendMail).mock.calls[0][0]

beforeEach(() => {
  resetSupabase()
  vi.mocked(sendMail).mockReset().mockResolvedValue('mj-1')
  admin.on('profiles', { data: [pledge, brother] })
})

describe('notifyBooking', () => {
  it('booking_requested: emails the brother with single-use confirm/decline links', async () => {
    await notifyBooking('booking_requested', booking, ids.pledge)

    const mail = sent()
    expect(mail.to).toEqual({ email: brother.email, name: brother.full_name })
    expect(mail.subject).toBe('Pat Pledge requested an interview')
    expect(mail.text).toMatch(/When: Friday, November 13, 2026 at 10:00\sAM – 11:00\sAM/)
    expect(mail.text).toContain('Where: Library')
    expect(mail.text).toContain(`http://app.test/bookings/${booking.id}`)

    const confirm = /Confirm: http:\/\/app\.test\/actions\/(\S+)/.exec(mail.text)![1]
    const decline = /Decline: http:\/\/app\.test\/actions\/(\S+)/.exec(mail.text)![1]
    expect(confirm).not.toBe(decline)

    const [inserted] = admin.op('action_tokens', 'insert') as Record<string, string>[][]
    expect(inserted).toHaveLength(2)
    expect(inserted).toEqual([
      expect.objectContaining({ action: 'confirm', booking_id: booking.id, token_hash: hashToken(confirm) }),
      expect.objectContaining({ action: 'decline', booking_id: booking.id, token_hash: hashToken(decline) }),
    ])
    const ttl = new Date(inserted[0].expires_at).getTime() - Date.now()
    expect(ttl).toBeGreaterThan(71.9 * 3600_000)
    expect(ttl).toBeLessThanOrEqual(72 * 3600_000)

    expect(admin.op('email_log', 'insert')).toEqual([
      { booking_id: booking.id, recipient_id: ids.brother, kind: 'booking_requested', provider_id: 'mj-1' },
    ])
  })

  it('booking_rescheduled by the pledge: brother must re-confirm via links', async () => {
    await notifyBooking('booking_rescheduled', booking, ids.pledge)
    expect(sent().to.email).toBe(brother.email)
    expect(sent().subject).toBe('Pat Pledge rescheduled your interview')
    expect(sent().text).toContain('Confirm: http://app.test/actions/')
    expect(admin.op('action_tokens', 'insert')).toHaveLength(1)
  })

  it('booking_rescheduled by the brother: just tells the pledge, no action links', async () => {
    await notifyBooking('booking_rescheduled', booking, ids.brother)
    expect(sent().to.email).toBe(pledge.email)
    expect(sent().subject).toBe('Bob Brother rescheduled your interview')
    expect(sent().text).not.toContain('/actions/')
    expect(admin.queriesFor('action_tokens')).toHaveLength(0)
    expect(admin.op('email_log', 'insert')[0]).toMatchObject({ recipient_id: ids.pledge })
  })

  it('booking_confirmed: emails the pledge', async () => {
    await notifyBooking('booking_confirmed', booking, ids.brother)
    expect(sent().to.email).toBe(pledge.email)
    expect(sent().subject).toBe('Bob Brother confirmed your interview')
  })

  it('booking_declined: emails the pledge with a link back to the app', async () => {
    await notifyBooking('booking_declined', booking, ids.brother)
    expect(sent().to.email).toBe(pledge.email)
    expect(sent().subject).toBe('Bob Brother declined your interview request')
    expect(sent().text).toContain('http://app.test')
  })

  it.each([
    ['pledge', ids.pledge, brother.email, 'Pat Pledge cancelled'],
    ['brother', ids.brother, pledge.email, 'Bob Brother cancelled'],
    ['an admin', ids.admin, pledge.email, 'An admin cancelled'],
  ])('booking_cancelled by %s: emails the other side', async (_who, actorId, to, phrase) => {
    await notifyBooking('booking_cancelled', booking, actorId)
    expect(sent().to.email).toBe(to)
    expect(sent().subject).toBe('Interview cancelled')
    expect(sent().text).toContain(phrase)
  })

  it('falls back to the raw slot string when it cannot be parsed', async () => {
    await notifyBooking('booking_confirmed', { ...booking, slot: 'weird' }, ids.brother)
    expect(sent().text).toContain('When: weird')
  })

  it('does nothing when a participant profile is missing', async () => {
    resetSupabase()
    admin.on('profiles', { data: [pledge] })
    await notifyBooking('booking_confirmed', booking, ids.brother)
    expect(sendMail).not.toHaveBeenCalled()
    expect(admin.queriesFor('email_log')).toHaveLength(0)
  })

  it('never throws when the profile lookup fails', async () => {
    resetSupabase()
    admin.on('profiles', { error: { message: 'boom' } })
    await expect(notifyBooking('booking_confirmed', booking, ids.brother)).resolves.toBeUndefined()
    expect(sendMail).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalled()
  })

  it('never throws when sending fails, and does not log the email', async () => {
    vi.mocked(sendMail).mockRejectedValueOnce(new Error('mailjet down'))
    await expect(notifyBooking('booking_confirmed', booking, ids.brother)).resolves.toBeUndefined()
    expect(admin.queriesFor('email_log')).toHaveLength(0)
  })

  it('never throws when creating action tokens fails', async () => {
    admin.on('action_tokens', { error: { message: 'insert failed' } })
    await expect(notifyBooking('booking_requested', booking, ids.pledge)).resolves.toBeUndefined()
    expect(sendMail).not.toHaveBeenCalled()
  })
})

describe('revokeActionTokens', () => {
  it('marks all unused tokens for the booking as used', async () => {
    await revokeActionTokens(ids.booking)
    const [q] = admin.queriesFor('action_tokens')
    expect(q.ops).toEqual([
      ['update', [{ used_at: expect.any(String) }]],
      ['eq', ['booking_id', ids.booking]],
      ['is', ['used_at', null]],
    ])
  })
})
