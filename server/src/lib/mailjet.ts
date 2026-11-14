import { env } from '../config/env.js'

interface MailBase {
  to: { email: string; name?: string }
}

/** Inline content. */
export interface ContentMail extends MailBase {
  subject: string
  text: string
  html?: string
}

/** A Mailjet-hosted template; subject and body come from the template unless overridden. */
export interface TemplateMail extends MailBase {
  templateId: number
  variables: Record<string, unknown>
  subject?: string
}

export type MailMessage = ContentMail | TemplateMail

export const mailEnabled = Boolean(env.MAILJET_API_KEY && env.MAILJET_SECRET_KEY && env.MAIL_FROM_EMAIL)

/**
 * Send one email via Mailjet's v3.1 Send API. Returns the Mailjet message ID,
 * or null when Mailjet isn't configured (useful in local dev).
 */
export async function sendMail(msg: MailMessage): Promise<string | null> {
  if (!mailEnabled) {
    const body = 'templateId' in msg ? `template=${msg.templateId} ${JSON.stringify(msg.variables)}` : msg.text
    console.info(`[mail disabled] to=${msg.to.email} subject="${msg.subject ?? '(template)'}"\n${body}`)
    return null
  }

  const auth = Buffer.from(`${env.MAILJET_API_KEY}:${env.MAILJET_SECRET_KEY}`).toString('base64')
  const res = await fetch('https://api.mailjet.com/v3.1/send', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      Messages: [
        {
          From: { Email: env.MAIL_FROM_EMAIL, Name: env.MAIL_FROM_NAME },
          To: [{ Email: msg.to.email, Name: msg.to.name }],
          ...('templateId' in msg
            ? { TemplateID: msg.templateId, TemplateLanguage: true, Variables: msg.variables, Subject: msg.subject }
            : { Subject: msg.subject, TextPart: msg.text, HTMLPart: msg.html }),
        },
      ],
    }),
  })

  const body = (await res.json().catch(() => null)) as
    | { Messages?: { Status: string; To?: { MessageID: number | string }[]; Errors?: unknown[] }[] }
    | null
  const result = body?.Messages?.[0]
  if (!res.ok || result?.Status !== 'success') {
    throw new Error(`Mailjet send failed (${res.status}): ${JSON.stringify(result?.Errors ?? body)}`)
  }
  return String(result.To?.[0]?.MessageID ?? '') || null
}
