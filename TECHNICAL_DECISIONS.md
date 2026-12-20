# ScreenFlow — Technical Decisions (ADR Log)

---

## ADR-001: Desktop Application Stack & Build Tooling

- **Status:** Accepted (M1). Package manager: **npm** (pnpm 10+ blocks Electron's postinstall binary download unless build scripts are approved).
- **Context:** ScreenFlow is a greenfield Windows desktop application requiring Electron, React, TypeScript, and fast iteration with clean main/preload/renderer separation. Verified environment: Windows 11 Build 26300 (x64), Node v24.19.0, pnpm 12.6.0, npm 11.3.0.
- **Decision:** Use **Electron 45.x** + **electron-vite 6.x** + **Vite 8.x** + **React 19.x** + **TypeScript 7.x** + **Vitest 5.x**, managed with **pnpm** (or npm if preferred by user).
- **Alternatives Considered:**
  1. *Electron Forge + Webpack/Vite*: Heavier scaffolding and config overhead for a small M1 prototype.
  2. *Manual Vite + tsc + concurrently*: More boilerplate to maintain main/preload/renderer hot reload and builds.
  3. *Tauri (Rust)*: Contradicts preferred Electron baseline and requires custom Windows Graphics Capture bindings + WebRTC stack.
- **Reasoning:** `electron-vite` provides first-class, zero-magic separation of `src/main`, `src/preload`, and `src/renderer`, fast HMR, native TypeScript support, and minimal dependencies.
- **Consequences:** Clean 3-entry build pipeline; straightforward to add a `receiver/` app in M3 and Windows packaging (`electron-builder`) after MVP validation.

---

## ADR-002: Modular Monolith Layout for M1

- **Status:** Accepted (M1). Renderer code lives under `src/renderer/src/` (electron-vite convention).
- **Context:** Section 4 calls for a modular monolith for the Windows sender with explicit module boundaries and a shared types module, without premature microservices or monorepo complexity.
- **Decision:** Start M1 as a single package repository with strict directory boundaries:
  - `src/shared/` — Domain types, IPC contracts, error codes.
  - `src/main/` — Electron Main process, `SourceManager`, IPC handlers, display-media handler.
  - `src/preload/` — Narrow `contextBridge` API (`window.screenflow`).
  - `src/renderer/` — React Control UI, `SessionManager`, `CaptureEngine`.
- **Alternatives Considered:**
  1. *Multi-package pnpm workspace (`packages/shared`, `apps/desktop`, `apps/receiver`) from Day 1*: Adds build-order and tsconfig project-reference overhead before M3 even begins.
- **Reasoning:** Smallest viable architecture for M1. When M3 introduces the LAN receiver, `src/shared/` can cleanly be extracted or imported as a workspace package without rewriting domain logic.
- **Consequences:** Minimal setup friction in M1; requires discipline to keep `src/shared/` free of Electron/DOM imports.

---

## ADR-003: Capture API Strategy (`setDisplayMediaRequestHandler` + `getDisplayMedia`)

- **Status:** Accepted (M1) — validated on Electron 45.8.2 / Win 11 26300 by `npm run smoke`: exact-source capture, `track ended` fires when the captured window closes, un-prepared requests are rejected (`AbortError`). Legacy fallback not needed.
- **Context:** In modern Electron, `desktopCapturer.getSources()` is restricted to the Main process. Renderer capture can use either the legacy `getUserMedia({ mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId } })` constraint or the modern `session.setDisplayMediaRequestHandler()` + `navigator.mediaDevices.getDisplayMedia()`.
- **Decision:** Use **`setDisplayMediaRequestHandler` + `getDisplayMedia({ video: true, audio: false })`** paired with a single-use `capture:prepare(sourceId)` IPC handshake from Renderer to Main.
- **Alternatives Considered:**
  1. *Legacy `getUserMedia` with `mandatory.chromeMediaSourceId`*: Deprecated Chromium-only constraint syntax; weaker TypeScript ergonomics and less future-proof.
- **Reasoning:** Officially recommended Electron capture flow; provides standard `MediaStreamTrack` semantics (`onended` when target window closes, `applyConstraints`), avoids showing an unstyled OS picker dialog, and enforces strict Main-process validation so a missing `sourceId` fails explicitly rather than falling back to another source.
- **Consequences:** Must validate `setDisplayMediaRequestHandler` behavior on Windows 11 Build 26300 + Electron 45.x early in M1 (especially window-close `onended` firing and minimized window behavior). If any Electron 45 quirk blocks it, legacy `getUserMedia` remains a documented fallback isolated inside `CaptureEngine`.

---

## ADR-004: Electron Security Baseline

- **Status:** Accepted (M1) — `sandbox: true` works with the bundled CJS preload. Additionally: IPC sender/frame validation, `will-navigate` and `window.open` denied, only `display-capture` permission granted (camera/mic denied), CSP in `index.html`.
- **Context:** Screen capture apps handle sensitive visual data and must adhere strictly to Section 8 security requirements.
- **Decision:** Enforce `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (verify preload compatibility; fallback to `sandbox: false` only if strictly needed and documented) on all `BrowserWindow`s. Expose only a minimal typed `window.screenflow` preload API (`listSources`, `prepareCapture`, `clearPendingCapture`).
- **Alternatives Considered:**
  1. *Exposing generic `ipcRenderer.invoke(channel, ...args)`*: Violates least-privilege principle and Section 8.
- **Reasoning:** Prevents arbitrary IPC/filesystem/shell access from renderer code.
- **Consequences:** Every new Main–Renderer interaction must be explicitly typed in `src/shared/ipc.ts` and wired through preload.

---

## ADR-005: Cross-Window Media Routing Strategy (M2.5 — Superseded Loopback with Direct No-Re-Encode)

- **Status:** Accepted (M2.5) — Spike on `file://` build (`Electron 45.8.2`, `sandbox: true`, `contextIsolation: true`) confirmed `samePid: true`, `docOk: true`, `SSIM = 1.000` vs captured track frame (zero re-encode loss), 60fps with 0 dropped frames, and 0 leaks across 10× open/close.
- **Decision:** Use **Direct Stream (`No re-encode`)** via `window.open('about:blank', 'screenflow-projection')` + Main `setWindowOpenHandler` + `did-create-window` + borderless `alwaysOnTop: 'screen-saver'` placement (`setBounds` ×2 for mixed-DPI). WebRTC is reserved strictly for LAN streaming (M3/M4).
- **Accepted Risk:** Control Renderer is a single point of failure (reload/crash closes Projection). Mitigated by `will-navigate` deny, `app.on('child-process-gone')` GPU crash recovery banner, and `powerSaveBlocker`.
- **Context:** `MediaStream` cannot be serialized across Electron IPC. M2 requires routing the single captured `MediaStream` from the Control Renderer to a dedicated Projection `BrowserWindow` on a secondary display without duplicating capture.
- **Decision:** Target **Local Loopback WebRTC (`RTCPeerConnection`)** over IPC signaling as the primary M2 architecture, with **same-process `window.open()` + `setWindowOpenHandler`** documented as a zero-copy fallback if M2 benchmarks show excessive latency or GPU overhead.
- **Alternatives Considered:**
  1. *Second `desktopCapturer` capture in Projection window*: Violates core architectural principle ("one capture session feeds multiple outputs") and doubles OS capture overhead.
  2. *Manual `VideoFrame` / Canvas frame copy over `MessagePort`*: High CPU/memory copy overhead and fragile timing.
- **Reasoning:** Loopback WebRTC keeps windows decoupled, reuses the exact WebRTC pipeline needed in M3, and supports simultaneous M4 hybrid output cleanly.
- **Consequences:** No projection code is written in M1, but `SessionManager` and `CaptureEngine` will expose a clean stream-subscription seam so M2 attaches without refactoring M1.

---

## ADR-006: Lightweight State Management

- **Status:** Accepted (M1) — `SessionManager` + `useSyncExternalStore`, no state library.
- **Context:** M1 has modest UI state (source list, selected source, session status, error banner).
- **Decision:** Keep `SessionManager` as a framework-agnostic TypeScript class/store with subscription callbacks, consumed by React via `useSyncExternalStore` (or simple React state hook). Do not add Redux or heavy state libraries; Zustand may be introduced later only if M3/M4 UI state complexity justifies it.
- **Alternatives Considered:**
  1. *Zustand in M1*: Lightweight, but unnecessary when `SessionManager` already needs to be unit-testable in pure Node/Vitest without React.
- **Reasoning:** Maximizes testability of session lifecycle and state transitions in Vitest while keeping M1 dependencies minimal.
- **Consequences:** Zero extra state-management dependency in M1; pure unit tests cover all state transitions.

---

## ADR-007: Linter = oxlint (not ESLint + typescript-eslint)

- **Status:** Accepted (M2.5 pre-step)
- **Context:** Project uses TypeScript 7 (native compiler). TS 7 ships no JS compiler API (`require('typescript').createSourceFile` is undefined) and `typescript-eslint@8.76` peers `typescript <6.1`, so ESLint's TypeScript parser cannot run.
- **Decision:** Use **oxlint** (standalone, parses TS/JSX itself) with `typescript`, `react` (incl. hooks), `oxc`, `unicorn` plugins; `correctness` = error, `suspicious` = warn; CI runs `oxlint --deny-warnings`.
- **Alternatives:** Downgrade to TS 6 for ESLint (loses TS 7 speed, churn); ESLint without type info via Babel parser (fragile with TS syntax).
- **Consequences:** No type-aware lint rules; type safety stays with `tsc --noEmit` strict. Revisit if typescript-eslint gains TS 7 support.
