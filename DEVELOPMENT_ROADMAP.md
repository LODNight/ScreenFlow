# ScreenFlow — Development Roadmap

> **Workflow Rule:** Work strictly in milestone order. Do not start the next milestone until current milestone acceptance criteria are met and explicitly approved by the user.

---

## M0 — Repository & Technical Feasibility Review
- **Status:** `DONE` (approved 2026-12-19)
- **Objectives:**
  - Inspect workspace, git state, OS, Node/package manager, and hardware capabilities.
  - Validate architectural feasibility (Windows 11 capture, Electron security, cross-window media routing, LAN WebRTC constraints).
  - Identify technical risks and unresolved assumptions.
  - Author all 6 required project documentation files.
  - Propose smallest viable M1 implementation plan.
- **Acceptance Criteria:**
  - Environment & repository state documented.
  - ADRs and risk register recorded.
  - M1 scope is small, testable, and free of out-of-scope features.
  - User approves M0 report before any code is written.

---

## M1 — Desktop Capture Prototype
- **Status:** `DONE` (verified & approved 2026-12-19; automated checks + real Electron smoke + human manual check passed).
- **Dependencies:** M0 approved.
- **Scope (Strictly M1 Only):**
  1. Initialize project scaffolding (`electron-vite` + React + TypeScript + Vitest, optional `git init` with `.gitignore` if approved).
  2. Implement `src/shared/` core domain contracts & IPC definitions.
  3. Implement Main-process `SourceManager` (`desktopCapturer`) + `DisplayMediaGate` (`setDisplayMediaRequestHandler`) + narrow Preload bridge (`contextIsolation: true`, `nodeIntegration: false`).
  4. Implement Renderer `CaptureEngine` (start/stop, track `onended` detection, conservative constraints, strict track cleanup) & `SessionManager` state machine.
  5. Build Control UI: grouped Screens/Windows selector, Refresh button, live `<video>` preview, Start/Stop Sharing controls, unmistakable active indicator, and actionable error display.
  6. Add Vitest unit tests for `SessionManager` transitions, `CaptureEngine` cleanup/no-duplicate guards, and `DisplayMediaGate` exact-source matching.
  7. Execute full Windows 11 manual test matrix.
- **Acceptance Criteria:**
  - Launches cleanly on Windows 11.
  - Lists screens and windows separately (excluding ScreenFlow's own window).
  - Previews a selected Chrome window and switches cleanly to another app window.
  - Stop Sharing cleanly terminates all tracks (no OS capture border or leaked tracks).
  - Repeated Start/Stop creates zero duplicate sessions or resource growth.
  - Closing the captured window reports source-ended/error without silently capturing another source.
  - Zero projection or network streaming code in M1.

---

## M2 — Local Projection
- **Status:** `DONE` (verified & approved 2026-12-20; 35/35 unit tests + 20/20 real Electron smoke checks + human multi-monitor check passed).
- **Dependencies:** M1 verified and approved.
- **Scope:**
  - Enumerate displays via `electron.screen`.
  - Target display selector in Control UI.
  - Dedicated content-only fullscreen Projection `BrowserWindow`.
  - Validate & benchmark cross-window media routing (Local Loopback WebRTC vs same-process fallback).
  - Graceful recovery on display disconnect / resolution or DPI change.
- **Acceptance Criteria:** Control UI remains usable on primary display while only the selected source renders fullscreen on the secondary display/projector.

---

## M3 — LAN Streaming
- **Status:** `TODO` (Blocked on M2 approval)
- **Dependencies:** M2 verified and approved.
- **Scope:**
  - Local WebSocket signaling server in Main process.
  - WebRTC sender (`RTCPeerConnection`) in Control Renderer reusing single capture stream.
  - Lightweight LAN Web Receiver client (1 sender → 1 receiver).
  - Connection status states & explicit approval/disconnect flow.
- **Acceptance Criteria:** A second PC on the same LAN views the selected source with stable playback and clean disconnect handling without internet/cloud services.

---

## M4 — Hybrid Output
- **Status:** `TODO` (Blocked on M3 approval)
- **Dependencies:** M3 verified and approved.
- **Scope:**
  - Simultaneous local projection + LAN streaming from one capture session.
  - Independent output toggles (stopping/failing one does not affect the other).
  - Source switching during an active session with predictable recovery.
- **Acceptance Criteria:** One selected source renders on both the local projector and LAN receiver simultaneously with independent control.

---

## M5 — Advanced Capabilities (Future / Uncommitted)
- **Status:** `BACKLOG`
- **Candidates (Estimate separately after M4):** Chrome tab capture extension, system/tab audio, multiple LAN receivers, quality presets & adaptive bitrate, diagnostics/reconnection, optional recording, HDMI capture-card input, receiver access control, Windows installer packaging.
