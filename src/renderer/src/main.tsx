import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { CaptureEngine } from './capture/captureEngine'
import { LoopbackProjectionOutput } from './projection/projectionOutput'
import { ProjectionView } from './projection/ProjectionView'
import { SessionManager } from './session/sessionManager'
import { App } from './App'
import './styles.css'

const root = createRoot(document.getElementById('root')!)

if (location.hash === '#projection') {
  root.render(
    <StrictMode>
      <ProjectionView />
    </StrictMode>
  )
} else {
  const engine = new CaptureEngine(window.screenflow, (constraints) => navigator.mediaDevices.getDisplayMedia(constraints))
  const projection = new LoopbackProjectionOutput(window.screenflow)
  const sessionManager = new SessionManager(engine, undefined, Date.now, projection)

  // Never keep capturing or leave an orphan projection window after control window closes.
  window.addEventListener('beforeunload', () => sessionManager.dispose())

  // Dev-only hook for the `npm run smoke` Electron check (main only loads #smoke when unpackaged).
  if (location.hash === '#smoke') Object.assign(window, { __sf: { sessionManager, engine } })

  root.render(
    <StrictMode>
      <App sessionManager={sessionManager} engine={engine} />
    </StrictMode>
  )
}
