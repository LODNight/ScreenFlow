# ScreenFlow — System Architecture

> **Status:** Proposed — M0 Baseline  
> **Architecture Style:** Modular Monolith (Windows Desktop Sender) + Separately Deployable Receiver (M3+)

---

## 1. High-Level Architecture Diagram

```text
                         WINDOWS SENDER PC (Electron)
┌─────────────────────────────────────────────────────────────────────────┐
│                            Main Process                                 │
│  ┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────┐ │
│  │ SourceDiscoverySvc  │  │ DisplayManager (M2) │  │ SignalingSrv    │ │
│  │ (desktopCapturer)   │  │ (electron.screen)   │  │ (WebSocket, M3) │ │
│  └──────────┬──────────┘  └──────────┬──────────┘  └────────┬────────┘ │
│             │ IPC (typed)            │ IPC                  │          │
├─────────────┼────────────────────────┼──────────────────────┼──────────┤
│             ▼   Preload Bridge (contextIsolation: true)     │          │
├─────────────┼────────────────────────┼──────────────────────┼──────────┤
│             ▼        Control Window (Renderer)              │          │
│  ┌─────────────────────┐      ┌──────────────────────────┐  │          │
│  │ Control UI (React)  │─────▶│ SessionManager           │  │          │
│  │ Source/Output/Ctrl  │      │ (State Machine & Routing)│  │          │
│  └─────────────────────┘      └────────────┬─────────────┘  │          │
│                                            ▼                │          │
│                               ┌──────────────────────────┐  │          │
│                               │ CaptureEngine            │  │          │
│                               │ (getDisplayMedia + Track │  │          │
│                               │  Lifecycle & Cleanup)    │  │          │
│                               └────────────┬─────────────┘  │          │
│                                            ▼                │          │
│                                    [MediaStream]            │          │
│                                   (Runtime Only)            │          │
│                                            │                │          │
│                               ┌────────────┴────────────┐   │          │
│                               ▼                         ▼   │          │
│                    ┌────────────────────┐    ┌─────────────────────┐   │
│                    │ ProjectionOutput   │    │ StreamingOutput     │   │
│                    │ (M2: Loopback RTC) │    │ (M3: LAN WebRTC)    │   │
│                    └─────────┬──────────┘    └──────────┬──────────┘   │
└──────────────────────────────┼──────────────────────────┼──────────────┘
                               │ IPC Signaling            │ LAN (WebRTC)
                               ▼                          ▼
                  ┌───────────────────────┐   ┌──────────────────────────┐
                  │ Projection Window     │   │ LAN Receiver Client (M3) │
                  │ (Renderer, M2)        │   │ (Web App / Browser)      │
                  │ HDMI / Secondary Mon  │   └──────────────────────────┘
                  └───────────────────────┘
```

---

## 2. Electron Process Responsibilities

| Process | Responsibilities | Must NOT Do |
| :--- | :--- | :--- |
| **Main Process** | Window lifecycle (`BrowserWindow`), OS source enumeration (`desktopCapturer.getSources`), display enumeration (`screen` API, M2), `setDisplayMediaRequestHandler` authorization for the user-selected source ID, typed IPC handlers, local WebSocket signaling server (M3). | Render UI, hold raw video frame buffers, run React state. |
| **Preload Script** | Expose a narrow, strictly typed `window.screenflow` API via `contextBridge.exposeInMainWorld`. Validate channel names and payload shapes. | Expose `ipcRenderer`, `fs`, `child_process`, or Node globals. |
| **Control Renderer** | React UI, `SessionManager` state machine, `CaptureEngine` (`getDisplayMedia`, `MediaStream` ownership & track cleanup), local preview `<video>`, output adapters (M2/M3). | Access Node APIs directly, store `MediaStream` inside serializable state. |
| **Projection Renderer (M2)** | Content-only `<video>` surface on the target display; receives stream via local loopback WebRTC (or validated fallback). | Display controls, menus, or capture directly from OS. |

---

## 3. Module Boundaries & Responsibilities

1. **Shared Contracts (`src/shared/`)**
   - Pure TypeScript domain types (`ShareSource`, `ShareSession`, `OutputState`, `CaptureOptions`, IPC channel/DTO definitions, typed error codes).
   - Zero runtime dependencies on Electron or DOM APIs.
2. **Source Manager (`src/main/sources/` + renderer facade)**
   - Calls `desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize, fetchWindowIcons })` in Main.
   - Normalizes results into `ShareSource[]` (screens and windows separated).
   - Filters out ScreenFlow's own `BrowserWindow` using `win.getMediaSourceId()`.
3. **Capture Engine (`src/renderer/capture/`)**
   - Owns the active `MediaStream` and its `MediaStreamVideoTrack` instances.
   - Coordinates with Main's `setDisplayMediaRequestHandler` via a single-use `prepareCapture(sourceId)` handshake so `navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })` binds strictly to the chosen source without OS picker popups.
   - Applies conservative constraints (`width`, `height`, `frameRate`) via `track.applyConstraints()` where supported.
   - Listens to `track.onended` to detect when a captured window closes or capture is revoked.
   - Guarantees idempotent `stop()` that calls `track.stop()` on every track and detaches `<video>.srcObject`.
4. **Session Manager (`src/renderer/session/`)**
   - Pure TypeScript state machine owning `ShareSession` (`idle` | `starting` | `sharing` | `stopping` | `error`).
   - Serializes start/stop/switch transitions to prevent race conditions and duplicate capture sessions.
   - Coordinates `CaptureEngine` and (in M2–M4) independent output adapters (`ProjectionOutput`, `StreamingOutput`).
   - Never stores live `MediaStream` objects inside serializable state.
5. **Projection Manager (M2 — Planned)**
   - Main process manages display enumeration (`screen.getAllDisplays()`) and dedicated fullscreen `BrowserWindow` placement.
   - Handles `display-removed` and `display-metrics-changed` safely.
6. **Streaming Manager & Receiver (M3 — Planned)**
   - Main process hosts a LAN-only WebSocket signaling server (`ws`).
   - Control Renderer manages `RTCPeerConnection` per receiver using the existing `CaptureEngine` `MediaStream`.
   - Receiver is a standalone lightweight web client served on LAN.

---

## 4. Capture Lifecycle & Data Flow (M1)

```text
[User clicks Refresh / App opens]
   │
   ▼
Control UI ──IPC: sources:list──▶ Main (desktopCapturer.getSources)
   │                                  └─ filters out ScreenFlow window
   ◀── ShareSource[] (screens + windows + dataURL thumbnails)
   │
[User selects source & clicks Start Capture / Preview]
   │
   ▼
SessionManager (idle ─▶ starting)
   ├─▶ IPC: capture:prepare(sourceId) ──▶ Main stores pending sourceId
   ├─▶ CaptureEngine calls navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
   │        └─▶ Main setDisplayMediaRequestHandler matches exact sourceId
   │            (fails cleanly if source disappeared — never falls back!)
   ├─▶ CaptureEngine attaches track.onended listener + applies CaptureOptions
   ├─▶ Control UI binds MediaStream to <video>.srcObject
   ▼
SessionManager (starting ─▶ sharing)

[Termination paths: User clicks Stop | Source window closes (track.onended) | App quits]
   │
   ▼
SessionManager (sharing ─▶ stopping)
   ├─▶ CaptureEngine stops all MediaStreamTracks & clears stream reference
   ├─▶ Control UI clears <video>.srcObject
   ├─▶ IPC: capture:clearPending
   ▼
SessionManager (stopping ─▶ idle | error)
```

---

## 5. Cross-Window Media Routing Design (M2/M4 Feasibility)

Because Electron IPC uses Structured Clone, a `MediaStream` **cannot** be passed over `ipcRenderer`/`ipcMain` between the Control window and the Projection window.

- **Primary Proposed Approach (M2):** **Local Loopback WebRTC (`RTCPeerConnection` on `127.0.0.1`)** between the Control Renderer and Projection Renderer, with SDP/ICE exchanged via a thin Main-process IPC relay.
  - Preserves a single capture session (`CaptureEngine` feeds both loopback peer and LAN peer).
  - Preserves full process isolation (`contextIsolation: true`, independent window lifecycles).
  - Expected sub-10ms latency on localhost; must be benchmarked in M2 for GPU/CPU overhead.
- **Documented Fallback (if M2 benchmarks show unacceptable encode overhead):** Same-process child window opened via `window.open()` + Main `setWindowOpenHandler` bounds placement, enabling direct zero-copy `video.srcObject = stream` assignment. Tradeoff: tighter renderer lifecycle coupling.

---

## 6. Known Technical Constraints (Windows 11)

1. **Minimized Windows:** Windows Graphics Capture (WGC) / DWM stops rendering minimized windows; capture may freeze or show black until restored.
2. **DRM / Protected Content:** Protected video surfaces (Widevine/PlayReady) render black by OS design.
3. **Elevated (Administrator) Windows:** Non-elevated ScreenFlow may fail to capture elevated windows due to Windows UIPI restrictions.
4. **Browser Tabs:** `desktopCapturer` enumerates whole windows and displays only; individual Chrome tabs require a future browser extension (M5).
5. **Mixed-DPI Multi-Monitor (M2):** Moving a `BrowserWindow` across displays with different Windows scale factors (e.g., 150% laptop + 100% projector) requires careful DIP bounds handling.
6. **LAN Firewall & mDNS (M3):** Windows Defender Firewall may prompt/block inbound signaling/WebRTC ports on LAN; Chromium mDNS ICE candidate obfuscation must be tested on receiver browsers.
