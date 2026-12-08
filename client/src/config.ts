/**
 * Build-time configuration (Vite inlines `import.meta.env`; restart `npm run dev` after changes).
 *
 * Supabase is always the hosted project. The API may be local while testing: `/api`
 * (the default) is proxied to localhost:3000 by Vite in dev and preview.
 */

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/

const env = {
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined,
}

/** What is wrong with the configuration; empty when it is usable. */
export function configProblems(): string[] {
  const problems: string[] = []
  for (const name of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'] as const) {
    if (!env[name]) problems.push(`${name} is not set.`)
  }
  const url = env.VITE_SUPABASE_URL
  if (url && LOCAL.test(url)) {
    problems.push(
      `VITE_SUPABASE_URL is ${url}, a local address. It must be the hosted Supabase project URL ` +
        '(https://<project-ref>.supabase.co), not the API server.',
    )
  }
  return problems
}
