import { createHash, randomBytes } from 'node:crypto'

/** Generate a URL-safe random token and its SHA-256 hash (as a PostgREST bytea hex literal). */
export function generateToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: hashToken(token) }
}

/** Hash a token into the `\x…` hex form PostgREST accepts for `bytea`. */
export function hashToken(token: string): string {
  return '\\x' + createHash('sha256').update(token).digest('hex')
}
