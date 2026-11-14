import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { idParam, isoDateTime, pagination, timeRange, uuid, validate } from '../src/lib/validation.js'

describe('uuid / idParam', () => {
  it('accepts v4 UUIDs and rejects junk', () => {
    expect(uuid.safeParse('11111111-1111-4111-8111-111111111111').success).toBe(true)
    expect(uuid.safeParse('not-a-uuid').success).toBe(false)
    expect(idParam.safeParse({ id: '123' }).success).toBe(false)
  })
})

describe('isoDateTime', () => {
  it.each(['2026-11-13T15:00:00Z', '2026-11-13T15:00:00.123Z', '2026-11-13T10:00:00-05:00'])('accepts %s', (v) => {
    expect(isoDateTime.safeParse(v).success).toBe(true)
  })

  it.each(['2026-11-13', '2026-11-13 15:00', 'tomorrow', ''])('rejects %j', (v) => {
    expect(isoDateTime.safeParse(v).success).toBe(false)
  })
})

describe('timeRange', () => {
  it('accepts start < end', () => {
    expect(timeRange.safeParse({ start: '2026-11-13T15:00:00Z', end: '2026-11-13T16:00:00Z' }).success).toBe(true)
  })

  it('rejects start == end and start > end, pointing at `end`', () => {
    for (const end of ['2026-11-13T15:00:00Z', '2026-11-13T14:00:00Z']) {
      const r = timeRange.safeParse({ start: '2026-11-13T15:00:00Z', end })
      expect(r.success).toBe(false)
      expect(r.error?.issues[0].path).toEqual(['end'])
    }
  })
})

describe('pagination', () => {
  it('defaults limit to 50 and coerces strings', () => {
    expect(pagination.parse({})).toEqual({ limit: 50 })
    expect(pagination.parse({ limit: '10' })).toEqual({ limit: 10 })
  })

  it('bounds limit to 1..100', () => {
    expect(pagination.safeParse({ limit: '0' }).success).toBe(false)
    expect(pagination.safeParse({ limit: '101' }).success).toBe(false)
    expect(pagination.safeParse({ limit: '2.5' }).success).toBe(false)
  })

  it('requires `before` to be an ISO datetime', () => {
    expect(pagination.safeParse({ before: 'yesterday' }).success).toBe(false)
    expect(pagination.parse({ before: '2026-11-13T15:00:00Z' }).before).toBe('2026-11-13T15:00:00Z')
  })
})

describe('validate middleware', () => {
  const app = new Hono().post('/', validate('json', z.object({ n: z.number() })), (c) =>
    c.json({ got: c.req.valid('json').n }),
  )

  it('passes valid input through', async () => {
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ n: 3 }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ got: 3 })
  })

  it('returns a consistent 400 body on failure', async () => {
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ n: 'three' }),
    })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('validation_error')
    expect(body.error.message).toBe('Invalid request')
    expect(body.error.issues.properties.n).toBeDefined()
  })
})
