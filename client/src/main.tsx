import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { configProblems } from './config'
import './index.css'

const root = createRoot(document.getElementById('root')!)

const problems = configProblems()

if (problems.length) {
  // Show the problem instead of a blank page. App is not imported here, because
  // lib/supabase.ts throws on load without a Supabase URL and key.
  root.render(
    <div className="app">
      <div className="auth">
        <div className="auth-inner">
          <span className="brand">ΚΘΠ Brother Booker</span>
          <h1>Not configured</h1>
          <div className="card">
            {problems.map((p) => (
              <div key={p} className="error-text">
                {p}
              </div>
            ))}
            <p className="muted small">
              Fix <code>client/.env</code> (or the host's build environment) and restart <code>npm run dev</code> or
              rebuild. See <code>client/.env.example</code>.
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
