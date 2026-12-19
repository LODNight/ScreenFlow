# ScreenFlow — Module Registry

| Module | Responsibility | Public Interface | Dependencies | Owned Files | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Shared Contracts** | Domain types, IPC contract, error codes/messages. | `ShareSource`, `ShareSession`, `CaptureOptions`, `DEFAULT_CAPTURE_OPTIONS`, `IPC`, `ScreenFlowApi`, `isValidSourceId`, `CaptureError`, `appError`, `toAppError` | none | `src/shared/*` | typecheck; exercised by all tests | `DONE (M1)` |
| **Source Manager (Main)** | Enumerate screens/windows, normalize, exclude control window, exact lookup. | `listShareSources(getSources, excludeIds)`, `findSource(getSources, id)`, `normalizeSource` | `electron.desktopCapturer` | `src/main/sources/sourceManager.ts` | smoke (lists, exclusion) | `DONE (M1)` |
| **Display Media Gate (Main)** | Single-use binding of the next `getDisplayMedia` to the prepared source; no fallback. | `prepare(id)`, `consume()`, `clear()` | Source Manager | `src/main/capture/displayMediaGate.ts` | `displayMediaGate.test.ts` (6) + smoke | `DONE (M1)` |
| **Main bootstrap** | Window creation, security (sandbox, nav/window-open deny, permission handlers), IPC sender validation, display-media handler. | — | electron | `src/main/index.ts` | smoke | `DONE (M1)` |
| **Dev smoke harness** | Dev-only real-Electron E2E check, `npm run smoke`. Disabled when packaged. | `runSmoke(win)` | electron | `src/main/devSmoke.ts` | is the test | `DONE (M1)` |
| **Preload Bridge** | Expose `window.screenflow` (3 methods), validate ids. | `listSources`, `prepareCapture`, `clearPendingCapture` | `contextBridge`, `ipcRenderer` | `src/preload/*` | typecheck + smoke | `DONE (M1)` |
| **Capture Engine (Renderer)** | Own the single MediaStream; start/stop; cancel in-flight; `onEnded`; leak counter. | `start(id, opts)`, `stop()`, `getStream()`, `liveTrackCount()`, `onEnded(cb)` | `window.screenflow`, `getDisplayMedia` | `src/renderer/src/capture/*` | `captureEngine.test.ts` (9) + smoke | `DONE (M1)` |
| **Session Manager (Renderer)** | Serialized session state machine; switch source; SOURCE_ENDED; dispose. | `getSnapshot`, `subscribe`, `start(source)`, `stop()`, `clearError()`, `dispose()`, `getStream()` | Capture Engine | `src/renderer/src/session/*` | `sessionManager.test.ts` (10) + smoke | `DONE (M1)` |
| **Control UI (Renderer)** | Sources panel, preview, controls, status, errors, diagnostics. | `App` | React, Session Manager | `src/renderer/src/{App.tsx,main.tsx,useSources.ts,styles.css}`, `src/renderer/index.html` | manual matrix (passed) | `DONE (M1)` |
| **Projection Manager** | Display enumeration, projection window, routing. | TBD | — | — | — | `DEFERRED (M2)` |
| **Streaming Manager / Receiver** | Signaling + WebRTC + receiver client. | TBD | — | — | — | `DEFERRED (M3)` |
