import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// A throwaway Standard Webhooks secret (base64 of "test-hook-secret-test-hook-secret").
const SECRET = 'v1,whsec_' + Buffer.from('test-hook-secret-test-hook-secret').toString('base64')

/** env is read at import, so load the app after setting the hook secret. */
async function load() {
  vi.resetModules()
  vi.stubEnv('SEND_EMAIL_HOOK_SECRET', SECRET)
  const { app } = await import('../src/app.js')
  return app
}

function sign(body: string, { secret = SECRET, timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const id = 'msg_test'
  const key = Buffer.from(secret.replace(/^v1,whsec_/, ''), 'base64')
  const sig = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')
  return { 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': `v1,${sig}` }
}

function payload(type: string) {
  return JSON.stringify({
    user: { email: 'pat@northeastern.edu', user_metadata: { full_name: 'Pat Doe' } },
    email_data: {
      token: '123456',
      token_hash: 'hash123',
      redirect_to: 'http://app.test',
      email_action_type: type,
      site_url: 'http://app.test',
      token_new: '',
      token_hash_new: '',
    },
  })
}

async function post(body: string, headers: Record<string, string>) {
  const app = await load()
  return app.request('/api/hooks/send-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  })
}

/** Mail is disabled in tests, so sendMail logs the message via console.info. */
const logged = () => vi.mocked(console.info).mock.calls.map((c) => String(c[0])).join('\n')

describe('POST /hooks/send-email', () => {
  beforeEach(() => {
    vi.mocked(console.info).mockClear()
  })

  it.each(['signup', 'magiclink'])('sends the 6-digit code with no link for %s', async (type) => {
    const body = payload(type)
    const res = await post(body, sign(body))
    expect(res.status).toBe(200)
    const mail = logged()
    expect(mail).toContain('to=pat@northeastern.edu')
    expect(mail).toContain('123456 is your Brother Booker code')
    expect(mail).toContain('Hi Pat,')
    expect(mail).not.toContain('/auth/v1/verify')
  })

  it('rejects a bad signature', async () => {
    const body = payload('magiclink')
    const res = await post(body, sign(body, { secret: 'v1,whsec_' + Buffer.from('wrong').toString('base64') }))
    expect(res.status).toBe(401)
    expect(logged()).toBe('')
  })

  it('rejects a stale timestamp', async () => {
    const body = payload('magiclink')
    const res = await post(body, sign(body, { timestamp: Math.floor(Date.now() / 1000) - 3600 }))
    expect(res.status).toBe(401)
  })

  it('rejects a body changed after signing', async () => {
    const res = await post(payload('signup'), sign(payload('magiclink')))
    expect(res.status).toBe(401)
  })
})
