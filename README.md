# ScreenFlow

Windows desktop app for choosing exactly what to share (a screen or a single window) and, in later milestones, routing it to a projector and/or LAN receivers.

**Current milestone:** M1 — desktop capture prototype (select source, live preview, start/stop with clean track release). See `DEVELOPMENT_ROADMAP.md`.

## Requirements
- Windows 10/11 x64, Node.js 20+ (developed on Node 24), npm.

## Scripts
| Command | What it does |
| :--- | :--- |
| `npm install` | Install dependencies (downloads Electron). |
| `npm run dev` | Run with hot reload. |
| `npm start` | Build and run the production bundle. |
| `npm test` | Unit tests (Vitest). |
| `npm run typecheck` | TypeScript checks for main/preload and renderer. |
| `npm run build` | Build to `out/`. |
| `npm run smoke` | Real-Electron end-to-end capture check (invasive; opens windows). |
| `npm run bench:headless` | Non-invasive Tier 2 benchmark (first-frame res, SSIM, leaks, 30s 60fps, switch latency phases). Supports `SCREENFLOW_BENCH_DISPLAY_ID`. |
| `npm run bench:visual` | Invasive Tier 3 benchmark (10x real-display moves with 5s countdown & Ctrl+C kill switch). |

## Docs
`PRODUCT_REQUIREMENTS.md` · `SYSTEM_ARCHITECTURE.md` · `TECHNICAL_DECISIONS.md` · `MODULE_REGISTRY.md` · `DEVELOPMENT_ROADMAP.md` · `TASK_TRACKER.md`
