import { vi } from 'vitest'

/**
 * A minimal in-memory stand-in for a Supabase client.
 *
 * Every `client.from(table)` call takes the next queued response for that table
 * (or `{ data: null, error: null }` if none is queued) and returns a chainable
 * builder: any method (`select`, `eq`, `insert`, `maybeSingle`, …) is recorded and
 * returns the builder, and awaiting it resolves to the queued response.
 *
 *   admin.on('bookings', { data: [row] })
 *   ...
 *   expect(admin.op('bookings', 'update')).toEqual([{ status: 'cancelled', ... }])
 */
export interface FakeResponse {
  data?: unknown
  error?: { code?: string; message?: string; details?: string } | null
}

export interface RecordedQuery {
  table: string
  ops: [method: string, args: unknown[]][]
}

export class FakeSupabase {
  private queues = new Map<string, FakeResponse[]>()
  queries: RecordedQuery[] = []
  auth = { getUser: vi.fn() }

  /** Queue responses for successive `from(table)` calls. */
  on(table: string, ...responses: FakeResponse[]) {
    const q = this.queues.get(table) ?? []
    q.push(...responses)
    this.queues.set(table, q)
    return this
  }

  from(table: string) {
    const resp = this.queues.get(table)?.shift() ?? {}
    const query: RecordedQuery = { table, ops: [] }
    this.queries.push(query)
    const result = { data: resp.data ?? null, error: resp.error ?? null }

    const builder: object = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') {
            return (res?: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
              Promise.resolve(result).then(res, rej)
          }
          return (...args: unknown[]) => {
            query.ops.push([String(prop), args])
            return builder
          }
        },
      },
    )
    return builder
  }

  /** All recorded queries against a table. */
  queriesFor(table: string) {
    return this.queries.filter((q) => q.table === table)
  }

  /** First argument of every call to `method` on `table`, in order. */
  op(table: string, method: string) {
    return this.queriesFor(table).flatMap((q) => q.ops.filter(([m]) => m === method).map(([, args]) => args[0]))
  }

  /** All argument lists of every call to `method` on `table`, in order. */
  opArgs(table: string, method: string) {
    return this.queriesFor(table).flatMap((q) => q.ops.filter(([m]) => m === method).map(([, args]) => args))
  }

  /** Responses that were queued but never consumed (useful to catch unexpected short-circuits). */
  pending() {
    return [...this.queues.entries()].filter(([, q]) => q.length).map(([t, q]) => [t, q.length] as const)
  }

  reset() {
    this.queues.clear()
    this.queries = []
    this.auth.getUser.mockReset()
  }
}

/** Service-role client (`supabaseAdmin`). */
export const admin = new FakeSupabase()
/** Caller-scoped client returned by `supabaseForUser` (RLS applies in real life). */
export const userDb = new FakeSupabase()

export const supabaseModule = {
  supabaseAdmin: admin,
  supabaseForUser: vi.fn(() => userDb),
}

export function resetSupabase() {
  admin.reset()
  userDb.reset()
  supabaseModule.supabaseForUser.mockClear()
}
