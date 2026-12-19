import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CaptureEngine } from './capture/captureEngine'
import { SessionManager } from './session/sessionManager'
import { App } from './App'
import './styles.css'

const engine = new CaptureEngine(window.screenflow, (constraints) => navigator.mediaDevices.getDisplayMedia(constraints))
const sessionManager = new SessionManager(engine)

// Never keep capturing after the control window goes away.
window.addEventListener('beforeunload', () => sessionManager.dispose())

// Dev-only hook for the `npm run smoke` Electron check (main only loads #smoke when unpackaged).
if (location.hash === '#smoke') Object.assign(window, { __sf: { sessionManager, engine } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App sessionManager={sessionManager} engine={engine} />
  </StrictMode>
)
