import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // The Hono API (server/) runs on :3000; proxying avoids CORS in dev.
    proxy: { '/api': 'http://localhost:3000' },
  },
})
