// Vercel Function for the API. The build compiles server/ (tsc → server/dist) first; this plain-JS
// file loads the compiled app, so Vercel never compiles the TypeScript itself.
// vercel.json rewrites /api/* here; the request keeps its original path, which the app routes on.
//
// The app is loaded lazily so a startup failure (usually a missing or local env var, thrown by
// server/src/config/env.ts) is answered with its reason instead of Vercel's bare
// FUNCTION_INVOCATION_FAILED. The message names the problem, never a secret value.
const loading = import('../server/dist/app.js')
// Handled per request below; this stops an early failure from counting as an unhandled rejection.
loading.catch(() => {})

async function handler(request) {
  let app
  try {
    ;({ app } = await loading)
  } catch (err) {
    // Node caches a failed import, so this repeats until a redeploy with fixed settings.
    console.error('API failed to start:', err)
    const message = err instanceof Error ? err.message : String(err)
    return Response.json({ error: { code: 'startup_failed', message } }, { status: 503 })
  }
  return app.fetch(request)
}

export const GET = handler
export const POST = handler
export const PUT = handler
export const PATCH = handler
export const DELETE = handler
export const OPTIONS = handler
export const HEAD = handler
