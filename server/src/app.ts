import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { secureHeaders } from 'hono/secure-headers'
import { env } from './config/env.js'
import { ApiError } from './lib/errors.js'
import { requireAuth } from './middleware/auth.js'
import { actions } from './routes/actions.js'
import { admin } from './routes/admin.js'
import { availability } from './routes/availability.js'
import { bookings } from './routes/bookings.js'
import { classes } from './routes/classes.js'
import { conversations } from './routes/conversations.js'
import { exemptions } from './routes/exemptions.js'
import { hooks } from './routes/hooks.js'
import { jobs } from './routes/jobs.js'
import { profiles } from './routes/profiles.js'
import { roster } from './routes/roster.js'

const api = new Hono()
  // Public
  .get('/health', (c) => c.json({ ok: true }))
  .route('/actions', actions)
  .route('/jobs', jobs)
  .route('/hooks', hooks)
  // Authenticated (Supabase access token in `Authorization: Bearer …`)
  .use('*', requireAuth)
  .route('/classes', classes)
  .route('/roster', roster)
  .route('/profiles', profiles)
  .route('/availability', availability)
  .route('/bookings', bookings)
  .route('/conversations', conversations)
  .route('/exemptions', exemptions)
  .route('/admin', admin)

export const app = new Hono()
  .use(logger())
  .use(secureHeaders())
  .use('/api/*', cors({ origin: env.CORS_ORIGINS, credentials: true }))
  .route('/api', api)
  .notFound((c) => c.json({ error: { code: 'not_found', message: 'Route not found' } }, 404))
  .onError((err, c) => {
    if (err instanceof HTTPException) {
      const code = err instanceof ApiError ? err.code : undefined
      return c.json({ error: { code: code ?? 'error', message: err.message } }, err.status)
    }
    console.error(err)
    return c.json({ error: { code: 'internal_error', message: 'Something went wrong' } }, 500)
  })

/** Export for a typed client: `hc<ApiType>('/api')` from `hono/client`. */
export type ApiType = typeof api
