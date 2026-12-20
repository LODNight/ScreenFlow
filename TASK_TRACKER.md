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

---

## M2 — Local Projection — `DONE` (verified & approved 2026-12-20)

| ID | Task | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| M2-1 | Commit & push M0 + M1 to `origin/main` | `DONE` | Commit `14a150a` pushed to `https://github.com/LODNight/ScreenFlow.git`. |
| M2-2 | Extend `src/shared/` with `DisplayInfo`, projection IPC & error codes | `DONE` | `src/shared/{types,errors,ipc}.ts`. |
| M2-3 | Implement Main `DisplayManager` (`electron.screen`) + `ProjectionManager` + sandboxed `projection.ts` preload | `DONE` | 4 unit tests (`displayManager.test.ts`); excludes projection window from sources; handles `display-removed` & `display-metrics-changed`. |
| M2-4 | Implement Loopback WebRTC routing (`LoopbackProjectionOutput` + content-only `ProjectionView`) | `DONE` | Single capture track routed over loopback `RTCPeerConnection` + `replaceTrack` on source switch; `Esc` safe exit. |
| M2-5 | Wire independent Projection toggle & target display selector into `SessionManager` & Control UI | `DONE` | 6 new M2 unit tests in `sessionManager.test.ts`; toggling/failing projection never stops capture. |
| M2-6 | Run typecheck, Vitest (35/35), build, and M1+M2 Electron smoke (17/17) | `DONE` | `typecheck=0`, `35/35` unit tests, `17/17` real Electron smoke on 2 displays. |
| M2-7 | Manual multi-monitor verification (human) | `DONE` | User verified on 2026-12-20 after mixed-DPI fullscreen fix, loopback bitrate tuning, and `video: true` + `applyConstraints` fix (`20/20` smoke checks). |


---

## M2.5 — M2 Hardening (on `wip/m2-projection`) — `IN_REVIEW`

| ID | Task | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| M2.5-0 | `.gitattributes`, `wip/m2-projection` branch, `oxlint` (ADR-007), GitHub Actions CI | `DONE` | Commit `26f7a86` pushed; `oxlint --deny-warnings` = 0 warnings/errors. |
| M2.5-1 | Spike Direct Stream (`file://`, `sandbox: true`) | `DONE` | PASS: `samePid=true`, `docOk=true`, `SSIM=1.000` vs track frame, 60fps `0` dropped, 0 leaks. |
| M2.5-2 | Native Resolution (`resizeMode: none`, 60fps, `contentHint='detail'`) + Physical DPI labels | `DONE` | Smoke verified `1920×1200 @ 60fps` (no 1080p cap); `displayManager.test.ts` verifies `1920×1200` & `3840×2160`. |
| M2.5-3 | GameMaker / GPU 2-layer `SourceManager` (`0×0` + thumbnail merge, HWND prefix match, 4s poll paused on hover) | `DONE` | 4 unit tests in `sourceManager.test.ts`; cheap `0×0` poll verified in smoke. |
| M2.5-4 | Direct Stream (`DirectProjectionOutput`) + borderless `screen-saver` + `globalShortcut` (`Ctrl+Shift+F12`) + `powerSaveBlocker` + GPU crash recovery | `DONE` | Smoke verified `1920×1200` on Projection, 10× open/close = 1 `BrowserWindow` alive, 0 IPC listener leak. |
| M2.5-5 | Seamless source switching (no `<video>` unmount, latest-wins `A→B→C` race test) + `PROJECTING` badge + 50× stress loop | `DONE` | 41/41 Vitest tests (incl. `A→B→C` race & GPU crash), 50× start/stop = 0 live tracks. |
| M2.5-6 | Human real-screen verification (sharpness, borderless Alt+Tab/taskbar, GameMaker, 2-display switching) | `TODO` | App launched (`electron-vite preview`); awaiting user confirmation before merging `wip/m2-projection` → `main`. |

### M2.5 Parts A–E Completed on `wip/m2-projection` (Pending Acceptance Gate — NOT merged to `main`)
- **Part A (`567ddd6`):** Split 3 test tiers (`npm test`, `bench:headless`, `bench:visual`), kill switch (`Ctrl+C`/keypress), 10s timeouts, `SCREENFLOW_BENCH=1` (`floating`), `SCREENFLOW_BENCH_DISPLAY_ID`.
- **Part B (`f97c6b7`):** Unthrottled 60fps 30s sustained check (`backgroundThrottling=false`): `1977` received vs `1800` expected at `3324×1912`, `median 18.1 ms`, `p95 24.5 ms`, `0` dropped (`PASS`).
- **Part C (`e79b2fa`):** Proved `+2×+1 px` on `Display 1 @ 125%` is `WS_THICKFRAME` on outer `getBounds()` while `getContentBounds()` is exact `0 px` in both directions (`1536×960` & `1280×720`); removed `setTimeout` re-assert hack.
- **Part D (`b487a5a`):** Instrumented 4 switch phases and eliminated second `getSources()` in `DisplayMediaGate` (single-operation reuse, no time-based cache): Window switch `1163.3 ms → 435.7 ms` (-62.5%), Screen switch `2193.3 ms → 1679.3 ms` (-23.4%).
- **Part E:** Consolidated report v2.4 (first-frame `videoWidth × videoHeight` verified `1920×1200` and `3840×2160`; discarded unverified Loopback numbers).
- **Tier 3 `npm run bench:visual` (user-run, 2026-12-20):** **PASS** — `Display 1 (1920×1200 @ 125%) ↔ Beyond TV (3840×2160 @ 300%)`: `exactBoundsCount: 10/10`, `mismatches: []`, `medianMs: 72.9` (includes 60ms settle sleep), `p95Ms: 77.6`.

