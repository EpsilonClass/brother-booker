import { zValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import { z } from 'zod'

/** zValidator that returns a consistent 400 error body. */
export const validate = <T extends z.ZodType, Target extends keyof ValidationTargets>(target: Target, schema: T) =>
  zValidator(target, schema, (result, c) => {
    if (!result.success) {
      return c.json(
        { error: { code: 'validation_error', message: 'Invalid request', issues: z.treeifyError(result.error) } },
        400,
      )
    }
  })

export const uuid = z.uuid()
export const isoDateTime = z.iso.datetime({ offset: true })

export const timeRange = z
  .object({ start: isoDateTime, end: isoDateTime })
  .refine((r) => new Date(r.start) < new Date(r.end), { message: 'start must be before end', path: ['end'] })

export const idParam = z.object({ id: uuid })

export const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: isoDateTime.optional(),
})
