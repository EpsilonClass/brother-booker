import { execSync } from 'node:child_process'
import { defineConfig } from 'vitest/config'

/**
 * Tests run the real app against the LOCAL Supabase stack built from ../supabase/migrations.
 * Nothing Supabase-related is mocked. Never point this at production — tests create users and rows.
 *
 *   npm run db:start   # once per session (needs Docker)
 *   npm test
 *
 * Connection details come from `supabase status`; set SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY /
 * SUPABASE_SECRET_KEY / SUPABASE_JWT_SECRET yourself to override.
 */
function localSupabase() {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY && process.env.SUPABASE_JWT_SECRET) {
    return {
      url: process.env.SUPABASE_URL,
      publishable: process.env.SUPABASE_PUBLISHABLE_KEY ?? '',
      secret: process.env.SUPABASE_SECRET_KEY,
      jwtSecret: process.env.SUPABASE_JWT_SECRET,
    }
  }

  let raw: string
  try {
    raw = execSync('./node_modules/.bin/supabase status -o json --workdir ..', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    throw new Error(
      'Local Supabase is not running. Start it with `npm run db:start` (needs Docker), then rerun.\n' +
        String((err as { stderr?: string }).stderr ?? err),
    )
  }

  // Key names have changed across CLI versions; accept either spelling.
  const s = JSON.parse(raw) as Record<string, string>
  const pick = (...keys: string[]) => keys.map((k) => s[k]).find(Boolean)
  const cfg = {
    url: pick('API_URL', 'api_url'),
    publishable: pick('PUBLISHABLE_KEY', 'ANON_KEY', 'anon_key'),
    secret: pick('SECRET_KEY', 'SERVICE_ROLE_KEY', 'service_role_key'),
    jwtSecret: pick('JWT_SECRET', 'jwt_secret'),
  }
  if (!cfg.url || !cfg.publishable || !cfg.secret || !cfg.jwtSecret) {
    throw new Error(`Could not read local Supabase settings from \`supabase status\`:\n${raw}`)
  }
  return cfg as Record<keyof typeof cfg, string>
}

const sb = localSupabase()
if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(sb.url)) {
  throw new Error(`Refusing to run tests against non-local Supabase: ${sb.url}`)
}

export default defineConfig({
  test: {
    include: ['tests/**/*.ts'],
    exclude: ['tests/helpers/**', 'tests/setup.ts', 'node_modules/**'],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // Hono's logger binds console.log at import, so hide stdout from passing tests.
    silent: 'passed-only',
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    env: {
      SUPABASE_URL: sb.url,
      SUPABASE_PUBLISHABLE_KEY: sb.publishable,
      SUPABASE_SECRET_KEY: sb.secret,
      SUPABASE_JWT_SECRET: sb.jwtSecret,
      APP_URL: 'http://app.test',
      CORS_ORIGINS: 'http://app.test',
      CRON_SECRET: 'test-cron-secret',
      // Mail stays disabled: sendMail prints the email instead, which tests read back.
      MAILJET_API_KEY: '',
      MAILJET_SECRET_KEY: '',
      MAIL_FROM_EMAIL: '',
      ACTION_TOKEN_TTL_HOURS: '72',
      APP_TIMEZONE: 'America/New_York',
    },
  },
})
