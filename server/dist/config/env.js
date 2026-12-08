function required(name) {
    const value = process.env[name];
    if (!value)
        throw new Error(`Missing required env var: ${name}`);
    return value;
}
export const env = {
    PORT: Number(process.env.PORT ?? 3000),
    SUPABASE_URL: required('SUPABASE_URL'),
    SUPABASE_PUBLISHABLE_KEY: required('SUPABASE_PUBLISHABLE_KEY'),
    SUPABASE_SECRET_KEY: required('SUPABASE_SECRET_KEY'),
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
    /** Mailjet template for Supabase auth emails (vars: first_name, auth_url). */
    MAILJET_AUTH_TEMPLATE_ID: Number(process.env.MAILJET_AUTH_TEMPLATE_ID ?? 8527896),
    /** Supabase "Send Email" auth hook secret, in the form `v1,whsec_…`. */
    SEND_EMAIL_HOOK_SECRET: process.env.SEND_EMAIL_HOOK_SECRET,
    MAIL_FROM_NAME: process.env.MAIL_FROM_NAME ?? 'Brother Booker',
    /** How long emailed confirm/decline links stay valid. */
    ACTION_TOKEN_TTL_HOURS: Number(process.env.ACTION_TOKEN_TTL_HOURS ?? 72),
};
