import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const root = createRoot(document.getElementById('root')!)

const missing = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'].filter((k) => !import.meta.env[k])

if (missing.length) {
  // Show the problem instead of a blank page. App is not imported here, because
  // lib/supabase.ts throws on load without these.
  root.render(
    <div className="app">
      <div className="auth">
        <div className="auth-inner">
          <span className="brand">ΚΘΠ Brother Booker</span>
          <h1>Not configured</h1>
          <div className="card">
            <div className="error-text">Missing {missing.join(' and ')}.</div>
            <p className="muted small">
              Locally: copy <code>client/.env.example</code> to <code>client/.env.local</code>, fill it in, and restart{' '}
              <code>npm run dev</code>. In production: set these in your host's build environment and rebuild.
            </p>
          </div>
        </div>
      </div>
    </div>,
  )
} else {
  void import('./App.tsx').then(({ default: App }) =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  )
}
