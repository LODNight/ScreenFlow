# ScreenFlow — Task Tracker

> **Status Legend:** `TODO` | `IN_PROGRESS` | `BLOCKED` | `DONE`  
> **Rule:** Never mark a task `DONE` without implementation evidence and relevant verification.

---

## M0 — Repository & Technical Feasibility Review — `DONE` (approved 2026-12-19)

| ID | Task | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| M0-1 | Read `ScreenFlow_Agent_Kickoff.md` | `DONE` | Full spec read. |
| M0-2 | Inspect repo & environment | `DONE` | Greenfield; Windows 11 Build 26300 x64; Node v24.19.0; npm 11.3.0; RTX 4060 Laptop. |
| M0-3 | Verify toolchain versions | `DONE` | electron 45.8.2, electron-vite 6.0.0, vite 8.4.4, react 19.3, typescript 7.1.2, vitest 5.1.2. |
| M0-4 | Feasibility & risks | `DONE` | `SYSTEM_ARCHITECTURE.md`, `TECHNICAL_DECISIONS.md`. |
| M0-5 | Documentation suite | `DONE` | 6 docs created. |
| M0-6 | User approval | `DONE` | Approved; repo connected to `origin` = github.com/LODNight/ScreenFlow (remote was empty). |

---

## M1 — Desktop Capture Prototype — `DONE` (verified & approved 2026-12-19)

| ID | Task | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| M1-1 | Scaffold electron-vite + React + TS + Vitest, `.gitignore` | `DONE` | npm chosen (Electron's postinstall works without pnpm build-script approval). `npm run build` passes. |
| M1-2 | Shared contracts | `DONE` | `src/shared/{types,errors,ipc}.ts`. |
| M1-3 | Main SourceManager + DisplayMediaGate + preload | `DONE` | `src/main/**`, `src/preload/**`. 6 gate unit tests; smoke: control window excluded, un-prepared `getDisplayMedia` denied. |
| M1-4 | CaptureEngine + SessionManager | `DONE` | 9 + 10 unit tests (cleanup, cancel-during-start, no duplicates, source-ended, switch). |
| M1-5 | Control UI | `DONE` | `src/renderer/src/App.tsx` + `styles.css`: grouped sources, Refresh, snapshot vs live preview, Start/Stop, header Stop, live pill, error banner, track diagnostics. |
| M1-6 | Automated verification | `DONE` | typecheck ✅, 25/25 Vitest ✅, build ✅, `npm run smoke` 12/12 ✅ on this Windows 11 machine (real capture). |
| M1-7 | Manual test matrix (human) | `DONE` | User verified on Windows 11 (2026-12-19): clean preview, window switching, clean stop. |

### Smoke evidence (`npm run smoke`, 2026-12-19, real Electron 45.8.2 on Win 11 26300)
- 2 screens, 10 windows listed; control window excluded; target window listed.
- Screen capture: 1920×1080 @ 30 fps, 1 live track → Stop → 0 live tracks.
- Window capture: 1 live track; switch to screen keeps exactly 1 live track.
- Closing captured window → `SOURCE_ENDED`, 0 live tracks, no fallback; restarting the vanished source → `SOURCE_NOT_FOUND`.
- `getDisplayMedia` without `prepareCapture` → rejected (`AbortError`).
- 20× start/stop → idle, 0 live tracks.
