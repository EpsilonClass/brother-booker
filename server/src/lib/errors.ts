import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { PostgrestError } from '@supabase/supabase-js'

export class ApiError extends HTTPException {
  constructor(status: ContentfulStatusCode, message: string, readonly code?: string) {
    super(status, { message })
  }
}

export const badRequest = (msg: string) => new ApiError(400, msg, 'bad_request')
export const unauthorized = (msg = 'Not authenticated') => new ApiError(401, msg, 'unauthorized')
export const forbidden = (msg = 'Forbidden') => new ApiError(403, msg, 'forbidden')
export const notFound = (msg = 'Not found') => new ApiError(404, msg, 'not_found')
export const conflict = (msg: string) => new ApiError(409, msg, 'conflict')

/** Translate a PostgREST/Postgres error into an HTTP error. */
export function dbError(err: PostgrestError): ApiError {
  switch (err.code) {
    case 'PGRST116': // .single() matched 0 (or >1) rows
      return notFound()
    case '23505': // unique_violation
      return conflict(err.details || err.message)
    case '23P01': // exclusion_violation (e.g. overlapping ranges)
      return conflict('That time overlaps an existing entry')
    case '23503': // foreign_key_violation
      return badRequest('Referenced record does not exist')
    case '23514': // check_violation
    case '22P02': // invalid_text_representation
    case '22000':
    case '22023': // invalid_parameter_value (raised by our database functions with a readable message)
      return badRequest(err.message)
    case 'P0002': // no_data_found (raised by our database functions)
      return notFound(err.message)
    case 'PT429': // our rate limit
      return new ApiError(429, err.message, 'rate_limited')
    case '42501': // insufficient_privilege (RLS)
      return forbidden()
    default:
      console.error('Unhandled database error', err)
      return new ApiError(500, 'Database error', 'db_error')
  }
}

/** Unwrap a list / `.single()` result, throwing on error. */
export function unwrap<T>(result: { data: T; error: PostgrestError | null }): NonNullable<T> {
  if (result.error) throw dbError(result.error)
  return result.data as NonNullable<T>
}

/** Unwrap a `.maybeSingle()` result where "no row" is a valid answer. */
export function unwrapMaybe<T>(result: { data: T; error: PostgrestError | null }): T | null {
  if (result.error) throw dbError(result.error)
  return result.data ?? null
}

/** Unwrap a `.maybeSingle()` result, throwing 404 when no row matched. */
export function unwrapFound<T>(result: { data: T; error: PostgrestError | null }, msg?: string): NonNullable<T> {
  if (result.error) throw dbError(result.error)
  if (result.data == null) throw notFound(msg)
  return result.data as NonNullable<T>
}
