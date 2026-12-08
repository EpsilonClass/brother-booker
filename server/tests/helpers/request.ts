import { app } from '../../src/app.js'

interface Options {
  method?: string
  body?: unknown
  headers?: Record<string, string>
}

/** Call the app in-process. `path` is relative to `/api`. */
export async function call(path: string, { method = 'GET', body, headers = {} }: Options = {}) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json: any = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  return { status: res.status, body: json, headers: res.headers }
}
