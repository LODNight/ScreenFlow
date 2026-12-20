import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CaptureEngine } from './capture/captureEngine'
import { DirectProjectionOutput } from './projection/directProjectionOutput'
import { SessionManager } from './session/sessionManager'
import { App } from './App'
import './styles.css'

const engine = new CaptureEngine(window.screenflow, (constraints) => navigator.mediaDevices.getDisplayMedia(constraints))
const projection = new DirectProjectionOutput(window.screenflow)
const sessionManager = new SessionManager(engine, undefined, Date.now, projection)

window.screenflow.onGpuCrashed((reason) => sessionManager.handleGpuCrash(reason))

// Never keep capturing or leave an orphan projection window after control window closes.
window.addEventListener('beforeunload', () => sessionManager.dispose())

// Dev-only hook for the `npm run smoke` Electron check (main only loads #smoke when unpackaged).
if (location.hash === '#smoke') Object.assign(window, { __sf: { sessionManager, engine, projection } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App sessionManager={sessionManager} engine={engine} projection={projection} />
  </StrictMode>
)
