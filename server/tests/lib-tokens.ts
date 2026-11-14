import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { generateToken, hashToken } from '../src/lib/tokens.js'

describe('hashToken', () => {
  it('returns the SHA-256 digest as a PostgREST bytea hex literal', () => {
    const expected = '\\x' + createHash('sha256').update('abc').digest('hex')
    expect(hashToken('abc')).toBe(expected)
    expect(hashToken('abc')).toMatch(/^\\x[0-9a-f]{64}$/)
  })

  it('is deterministic and input-sensitive', () => {
    expect(hashToken('one')).toBe(hashToken('one'))
    expect(hashToken('one')).not.toBe(hashToken('two'))
  })
})

describe('generateToken', () => {
  it('returns a URL-safe 32-byte token and its hash', () => {
    const { token, hash } = generateToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(hash).toBe(hashToken(token))
  })

  it('produces unique tokens', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateToken().token))
    expect(tokens.size).toBe(50)
  })

  it('fits the action route token length limits (20–200 chars)', () => {
    const { token } = generateToken()
    expect(token.length).toBeGreaterThanOrEqual(20)
    expect(token.length).toBeLessThanOrEqual(200)
  })
})
