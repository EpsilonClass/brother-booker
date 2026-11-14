import { createHmac, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { env } from '../config/env.js'
import { sendMail } from '../lib/mailjet.js'

/**
TODO: when the server is hosted add mailjet webhook override so we can stop using the default Supabase template
 */

interface SendEmailPayload {
  user: {
    email: string
    new_email?: string
    user_metadata?: { first_name?: string; full_name?: string }
  }
  email_data: {
    token: string
    token_hash: string
    redirect_to: string
    email_action_type: string
    site_url: string
    token_new: string
    token_hash_new: string
  }
}

const TOLERANCE_SECONDS = 5 * 60

/** Verify a Standard Webhooks signature (what Supabase uses for HTTP auth hooks). */
function verifySignature(secret: string, headers: Headers, body: string): boolean {
  const id = headers.get('webhook-id')
  const timestamp = headers.get('webhook-timestamp')
  const signatures = headers.get('webhook-signature')
  if (!id || !timestamp || !signatures) return false
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false

  const key = Buffer.from(secret.replace(/^v1,whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest()
  return signatures.split(' ').some((entry) => {
    const [version, sig] = entry.split(',')
    if (version !== 'v1' || !sig) return false
    const given = Buffer.from(sig, 'base64')
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
}

function verifyUrl(tokenHash: string, type: string, redirectTo: string): string {
  const url = new URL('/auth/v1/verify', env.SUPABASE_URL)
  url.searchParams.set('token', tokenHash)
  url.searchParams.set('type', type)
  url.searchParams.set('redirect_to', redirectTo)
  return url.toString()
}

function firstName(meta: SendEmailPayload['user']['user_metadata']): string | undefined {
  return meta?.first_name || meta?.full_name?.trim().split(/\s+/)[0] || undefined
}

/** Errors in the shape Supabase Auth expects from a hook. */
const hookError = (http_code: number, message: string) => ({ error: { http_code, message } })

export const hooks = new Hono().post('/send-email', async (c) => {
  if (!env.SEND_EMAIL_HOOK_SECRET) return c.json(hookError(500, 'Send email hook not configured'), 500)

  const raw = await c.req.text()
  if (!verifySignature(env.SEND_EMAIL_HOOK_SECRET, c.req.raw.headers, raw)) {
    return c.json(hookError(401, 'Invalid signature'), 401)
  }

  const { user, email_data: data } = JSON.parse(raw) as SendEmailPayload
  const type = data.email_action_type
  const name = firstName(user.user_metadata)
  // Omit first_name when unknown so the template's default ("User") is used.
  const send = (email: string, tokenHash: string) =>
    sendMail({
      to: { email, name },
      templateId: env.MAILJET_AUTH_TEMPLATE_ID,
      variables: { ...(name && { first_name: name }), auth_url: verifyUrl(tokenHash, type, data.redirect_to) },
    })

  try {
    if (type === 'reauthentication') {
      // OTP only — there's no link to put in the template.
      await sendMail({
        to: { email: user.email, name },
        subject: 'Your verification code',
        text: `Your verification code is ${data.token}`,
      })
    } else if (type === 'email_change' && data.token_hash_new) {
      // Secure email change: Supabase's naming is reversed for backward compatibility —
      // token_hash_new goes to the current address, token_hash to the new one.
      await Promise.all([send(user.email, data.token_hash_new), send(user.new_email!, data.token_hash)])
    } else {
      await send(type === 'email_change' ? user.new_email! : user.email, data.token_hash)
    }
  } catch (err) {
    console.error(`Send email hook failed (${type})`, err)
    return c.json(hookError(500, 'Failed to send email'), 500)
  }

  return c.json({})
})
