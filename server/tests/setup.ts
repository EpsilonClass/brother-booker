import { beforeEach, vi } from 'vitest'

// The app logs every request and some expected failure paths; keep test output readable.
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
