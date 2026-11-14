function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required env var: ${name}`)
  return value
}

export const env = {
  PORT: Number(process.env.PORT ?? 3000),
  SUPABASE_URL: required('SUPABASE_URL'),
  SUPABASE_ANON_KEY: required('SUPABASE_ANON_KEY'),
  SUPABASE_SERVICE_ROLE_KEY: required('SUPABASE_SERVICE_ROLE_KEY'),
  /** Public URL of the client app; used to build links in emails. */
  APP_URL: process.env.APP_URL ?? 'http://localhost:5173',
  /** Comma-separated list of allowed CORS origins. */
  CORS_ORIGINS: (process.env.CORS_ORIGINS ?? process.env.APP_URL ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim()),
  /** Shared secret for scheduled job endpoints (sent as `Authorization: Bearer <secret>`). */
  CRON_SECRET: process.env.CRON_SECRET,
  MAILJET_API_KEY: process.env.MAILJET_API_KEY,
  MAILJET_SECRET_KEY: process.env.MAILJET_SECRET_KEY,
  MAIL_FROM_EMAIL: process.env.MAIL_FROM_EMAIL,
  MAIL_FROM_NAME: process.env.MAIL_FROM_NAME ?? 'Brother Booker',
  /** How long emailed confirm/decline links stay valid. */
  ACTION_TOKEN_TTL_HOURS: Number(process.env.ACTION_TOKEN_TTL_HOURS ?? 72),
}
