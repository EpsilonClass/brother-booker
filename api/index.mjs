// Vercel Function for the API. The build compiles server/ (tsc → server/dist) first; this plain-JS
// file loads the compiled app, so Vercel never compiles the TypeScript itself.
// vercel.json rewrites /api/* here; the request keeps its original path, which the app routes on.
import { app } from '../server/dist/app.js'

const handler = (request) => app.fetch(request)

export const GET = handler
export const POST = handler
export const PUT = handler
export const PATCH = handler
export const DELETE = handler
export const OPTIONS = handler
export const HEAD = handler
