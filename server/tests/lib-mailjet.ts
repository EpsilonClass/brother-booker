import { beforeEach, describe, expect, it, vi } from 'vitest'

const msg = { to: { email: 'pat@example.com', name: 'Pat' }, subject: 'Hello', text: 'Body', html: '<p>Body</p>' }

/** `mailEnabled` is computed at import time, so re-import the module after changing env. */
async function load(enabled: boolean) {
  vi.resetModules()
  vi.stubEnv('MAILJET_API_KEY', enabled ? 'key' : '')
  vi.stubEnv('MAILJET_SECRET_KEY', enabled ? 'secret' : '')
  vi.stubEnv('MAIL_FROM_EMAIL', enabled ? 'noreply@example.com' : '')
  vi.stubEnv('MAIL_FROM_NAME', 'Brother Booker')
  return import('../src/lib/mailjet.js')
}

function mockFetch(status: number, body: unknown) {
  const fetch = vi.fn().mockResolvedValue(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('sendMail', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  describe('when Mailjet is not configured', () => {
    it('logs instead of sending and returns null', async () => {
      const { sendMail, mailEnabled } = await load(false)
      const fetch = mockFetch(200, {})
      expect(mailEnabled).toBe(false)
      await expect(sendMail(msg)).resolves.toBeNull()
      expect(fetch).not.toHaveBeenCalled()
      expect(console.info).toHaveBeenCalledWith(expect.stringContaining('to=pat@example.com'))
    })
  })

  describe('when Mailjet is configured', () => {
    it('POSTs to the v3.1 send API with basic auth and the message payload', async () => {
      const { sendMail, mailEnabled } = await load(true)
      const fetch = mockFetch(200, { Messages: [{ Status: 'success', To: [{ MessageID: 12345 }] }] })
      expect(mailEnabled).toBe(true)

      await expect(sendMail(msg)).resolves.toBe('12345')

      expect(fetch).toHaveBeenCalledOnce()
      const [url, init] = fetch.mock.calls[0]
      expect(url).toBe('https://api.mailjet.com/v3.1/send')
      expect(init.method).toBe('POST')
      expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('key:secret').toString('base64')}`)
      expect(JSON.parse(init.body)).toEqual({
        Messages: [
          {
            From: { Email: 'noreply@example.com', Name: 'Brother Booker' },
            To: [{ Email: 'pat@example.com', Name: 'Pat' }],
            Subject: 'Hello',
            TextPart: 'Body',
            HTMLPart: '<p>Body</p>',
          },
        ],
      })
    })

    it('returns null when Mailjet omits the message ID', async () => {
      const { sendMail } = await load(true)
      mockFetch(200, { Messages: [{ Status: 'success', To: [] }] })
      await expect(sendMail(msg)).resolves.toBeNull()
    })

    it('throws on a non-2xx response', async () => {
      const { sendMail } = await load(true)
      mockFetch(401, { ErrorMessage: 'bad creds' })
      await expect(sendMail(msg)).rejects.toThrow(/Mailjet send failed \(401\)/)
    })

    it('throws when the message status is not success', async () => {
      const { sendMail } = await load(true)
      mockFetch(200, { Messages: [{ Status: 'error', Errors: [{ ErrorMessage: 'invalid to' }] }] })
      await expect(sendMail(msg)).rejects.toThrow(/invalid to/)
    })

    it('throws when the body is not JSON', async () => {
      const { sendMail } = await load(true)
      mockFetch(502, '<html>bad gateway</html>')
      await expect(sendMail(msg)).rejects.toThrow(/Mailjet send failed \(502\)/)
    })
  })
})
