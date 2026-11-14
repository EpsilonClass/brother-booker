import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.ts'],
    exclude: ['tests/helpers/**', 'tests/setup.ts', 'node_modules/**'],
    setupFiles: ['tests/setup.ts'],
    // Fixed env so tests never touch a real Supabase project or Mailjet.
    env: {
      SUPABASE_URL: 'http://supabase.test',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      SUPABASE_SECRET_KEY: 'sb_secret_test',
      APP_URL: 'http://app.test',
      CORS_ORIGINS: 'http://app.test',
      CRON_SECRET: 'test-cron-secret',
      MAILJET_API_KEY: '',
      MAILJET_SECRET_KEY: '',
      MAIL_FROM_EMAIL: '',
      ACTION_TOKEN_TTL_HOURS: '72',
      APP_TIMEZONE: 'America/New_York',
    },
    // Hono's logger binds console.log at import, so hide stdout from passing tests.
    silent: 'passed-only',
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
})
