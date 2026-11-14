import { describe, expect, it } from 'vitest'
import { parseRange, toRange, withRange } from '../src/lib/range.js'

describe('toRange', () => {
  it('builds a half-open range literal with normalized ISO timestamps', () => {
    expect(toRange('2026-11-13T15:00:00Z', '2026-11-13T16:00:00Z')).toBe(
      '[2026-11-13T15:00:00.000Z,2026-11-13T16:00:00.000Z)',
    )
  })

  it('converts offsets to UTC', () => {
    expect(toRange('2026-11-13T10:00:00-05:00', '2026-11-13T11:30:00-05:00')).toBe(
      '[2026-11-13T15:00:00.000Z,2026-11-13T16:30:00.000Z)',
    )
  })
})

describe('parseRange', () => {
  it('parses the quoted PostgREST format', () => {
    expect(parseRange('["2026-11-13 15:00:00+00","2026-11-13 16:00:00+00")')).toEqual({
      start: '2026-11-13T15:00:00.000Z',
      end: '2026-11-13T16:00:00.000Z',
    })
  })

  it('parses unquoted ranges and any bound brackets', () => {
    expect(parseRange('(2026-11-13T15:00:00Z,2026-11-13T16:00:00Z]')).toEqual({
      start: '2026-11-13T15:00:00.000Z',
      end: '2026-11-13T16:00:00.000Z',
    })
  })

  it('round-trips with toRange', () => {
    const r = toRange('2026-11-13T15:00:00Z', '2026-11-13T16:00:00Z')
    expect(parseRange(r)).toEqual({ start: '2026-11-13T15:00:00.000Z', end: '2026-11-13T16:00:00.000Z' })
  })

  it.each([null, undefined, '', 'not a range', '[a,b,c)'])('returns null for %j', (v) => {
    expect(parseRange(v as string | null | undefined)).toBeNull()
  })
})

describe('withRange', () => {
  it('replaces the given column with a {start, end} object and keeps other fields', () => {
    const row = { id: 'x', period: '["2026-11-13 15:00:00+00","2026-11-13 16:00:00+00")' }
    expect(withRange(row, 'period')).toEqual({
      id: 'x',
      period: { start: '2026-11-13T15:00:00.000Z', end: '2026-11-13T16:00:00.000Z' },
    })
  })

  it('yields null for an unparseable range', () => {
    expect(withRange({ slot: 'garbage' }, 'slot')).toEqual({ slot: null })
  })
})
