/**
 * Helpers for Postgres `tstzrange`. PostgREST serializes ranges as strings like
 * `["2026-11-13 15:00:00+00","2026-11-13 16:00:00+00")`.
 */
export interface TimeRange {
  start: string
  end: string
}

/** Build a half-open `[start,end)` range literal from ISO timestamps. */
export function toRange(start: string, end: string): string {
  return `[${new Date(start).toISOString()},${new Date(end).toISOString()})`
}

export function parseRange(value: string | null | undefined): TimeRange | null {
  if (!value) return null
  const m = /^[[(]"?([^",]*)"?,"?([^",]*)"?[\])]$/.exec(value)
  if (!m) return null
  return { start: new Date(m[1]).toISOString(), end: new Date(m[2]).toISOString() }
}

/** Replace a `tstzrange` column on a row with a `{start, end}` object. */
export function withRange<T extends Record<string, unknown>, K extends keyof T>(row: T, key: K) {
  return { ...row, [key]: parseRange(row[key] as string) } as Omit<T, K> & { [P in K]: TimeRange | null }
}
