import { createHmac, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { env } from '../config/env.js'
import { sendMail } from '../lib/mailjet.js'

/**
 * NOT IN USE: sign-in currently uses Supabase's own Magic Link email (the hook is off in the
 * Supabase dashboard). Kept for when mail can be sent from a domain the chapter controls.
 *
 * Supabase Auth "Send Email" hook (Dashboard → Authentication → Hooks → Send Email → HTTPS,
 * URL `https://<api-host>/api/hooks/send-email`, secret in SEND_EMAIL_HOOK_SECRET).
 * Supabase stops sending auth emails itself and POSTs the email data here instead.
 *
 * Sign-in emails carry only the one-time code, never a link: university mail scanners open
 * links to check them, which uses up a one-time link before the member can click it.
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

/** Email action types Supabase sends for signInWithOtp: first sign-in, returning member, plain OTP. */
const SIGN_IN_TYPES = new Set(['signup', 'magiclink', 'email'])

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

/** The sign-in code email. Plain text plus simple inline-styled HTML that renders in Outlook. */
export function loginCodeEmail(code: string, name?: string) {
  const hello = name ? `Hi ${name},` : 'Hi,'
  const subject = `${code} is your Brother Booker code`
  const text = `${hello}\n\nYour Brother Booker sign-in code is ${code}\n\nIt expires in 15 minutes. If you didn't try to sign in, you can ignore this email.`
  const html = `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#f4f6fa;font-family:Helvetica,Arial,sans-serif;color:#14213d">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px">
      <tr><td style="font-size:14px;font-weight:bold;letter-spacing:1px;color:#1d3461">ΚΘΠ BROTHER BOOKER</td></tr>
      <tr><td style="padding-top:24px;font-size:16px">${escapeHtml(hello)}</td></tr>
      <tr><td style="padding-top:8px;font-size:16px">Enter this code to sign in:</td></tr>
      <tr><td style="padding:24px 0;font-size:36px;font-weight:bold;letter-spacing:8px;font-family:Menlo,Consolas,monospace">${escapeHtml(code)}</td></tr>
      <tr><td style="font-size:14px;color:#5c6b82">It expires in 15 minutes. If you didn't try to sign in, you can ignore this email.</td></tr>
    </table>
  </td></tr></table>
</body></html>`
  return { subject, text, html }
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
    if (SIGN_IN_TYPES.has(type)) {
      const id = await sendMail({ to: { email: user.email, name }, ...loginCodeEmail(data.token, name) })
      console.info(`Send email hook: ${type} code sent (Mailjet message ${id ?? 'not sent: mail disabled'})`)
    } else if (type === 'reauthentication') {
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
