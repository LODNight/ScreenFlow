# ScreenFlow — Product Requirements Document (PRD)

> **Status:** Draft — M0 Baseline  
> **Target Platform:** Windows 11 / Windows 10 (64-bit) Desktop Application  
> **Source Contract:** `ScreenFlow_Agent_Kickoff.md`

---

## 1. Product Vision

ScreenFlow is a Windows desktop utility for flexible, controlled screen sharing that decouples **what is captured** from **where it is displayed**. Instead of relying on Windows display duplication (`Win + P`), users select a specific display or application window and route that single capture session simultaneously to:

1. **Local projection** — a connected HDMI projector or secondary monitor.
2. **Network receiver(s)** — one or more computers on the same local area network (LAN).

**Core Architectural Principle:**

> One selected source and one capture session feed multiple independent outputs. Enabling, disabling, or recovering one output must never unnecessarily restart or disrupt the capture session or other active outputs.

---

## 2. Target Users & Primary Use Cases

### Primary Persona: Presenter / Teacher on Windows Laptop
- Connects an HDMI projector or external monitor to a Windows laptop.
- Wants to share **only** a specific application window (e.g., Chrome, PowerPoint, IDE) to the projector and/or a LAN receiver while keeping ScreenFlow controls, speaker notes, or private apps on the primary display.

### Core Use Cases
1. **Window-Only Preview & Capture (M1):** Select an application window (e.g., Chrome) or display, preview it live in ScreenFlow, verify only the chosen source is captured, and stop cleanly without lingering OS capture indicators.
2. **Dedicated Local Projection (M2):** Route the captured source fullscreen onto a selected secondary display/projector while keeping the ScreenFlow control UI on the primary display.
3. **LAN Streaming (M3):** Stream the captured source over the local network to a receiver on another machine without cloud accounts, internet access, or external relays.
4. **Simultaneous Hybrid Output (M4):** Project locally and stream over LAN from the exact same capture session, toggling either output independently.

---

## 3. Functional Requirements

### FR-1: Source Discovery & Selection
- Discover available **screens** (displays) and **application windows** separately.
- Display screens and windows in clearly separated UI groups with thumbnails (where available) and clear active selection state.
- Provide a manual **Refresh Sources** action.
- Exclude ScreenFlow's own control window (and projection window in M2+) from the default selectable window list to prevent accidental self-capture.
- Handle source disappearance (e.g., target window closed) explicitly without silently falling back to another source.

### FR-2: Capture Lifecycle & Preview
- Preview the selected source before or during sharing.
- Require an explicit user action to start sharing; never auto-start capture on launch.
- Provide an unmistakable active-sharing indicator and a persistent, immediately accessible **Stop Sharing** action.
- Guarantee deterministic cleanup of all `MediaStreamTrack` instances on Stop, source switch, error, and application exit.
- Prevent duplicate active capture sessions.

### FR-3: Local Projection Output (M2)
- Enumerate connected displays independently of capture sources.
- Allow selecting a target projection display.
- Render content-only fullscreen output on the target display (no chrome, menus, or controls; neutral dark background when idle).
- Recover gracefully on target display disconnect or resolution/DPI change.

### FR-4: LAN Network Streaming Output (M3)
- Transport video via WebRTC; use WebSocket strictly for signaling and session coordination.
- Operate LAN-first with zero cloud dependencies, accounts, or TURN relays.
- Display clear connection states (`waiting`, `connecting`, `connected`, `reconnecting`, `disconnected`).
- Require explicit connection/approval flow so unknown receivers cannot silently attach.
- Provide a lightweight receiver view (content fills viewport preserving aspect ratio, unobtrusive status, disconnect button, zero sender controls).

### FR-5: Hybrid Output & Session Routing (M4)
- Support all 4 output combinations:
  - Projection `Off` + Network `Off` → Idle / no active output.
  - Projection `On` + Network `Off` → Local projection only.
  - Projection `Off` + Network `On` → LAN streaming only.
  - Projection `On` + Network `On` → Simultaneous projection and LAN streaming from one capture session.
- Failure or disconnect in one output (e.g., receiver drops) must not stop the other healthy output.

---

## 4. Non-Functional Requirements

### NFR-1: Performance
- Start with a conservative capture profile (e.g., up to 1080p @ 30 fps) and measure real performance before raising defaults. Do not hardcode 1080p60 guarantees.
- Prefer hardware encoding when available and stable (e.g., NVENC/MediaFoundation via Chromium WebRTC).
- Avoid duplicate captures, unnecessary frame copies, and redundant encoding passes.
- Keep the Control UI responsive while capture/streaming is active.
- Log capture/streaming metrics during development.

### NFR-2: Reliability
- Zero leaked media tracks after Stop or app shutdown.
- Deterministic state machine transitions (`idle` → `starting` → `sharing` → `stopping` → `idle` / `error`).
- Visible, actionable error messages for capture failures, closed windows, and display/network drops.

### NFR-3: Security & Privacy
- Electron renderer security baseline: `contextIsolation: true`, `nodeIntegration: false`, narrow validated preload API.
- No arbitrary filesystem, shell, or raw IPC exposure to renderers.
- Explicit user action required to begin sharing; unmistakable active indicator.
- LAN-only MVP: zero screen content sent to cloud services.

### NFR-4: Visual & UX Direction
- Calm, professional utility-app aesthetic (dark neutral theme).
- Prioritize clarity, readability, and fast operation over decorative animations, gradients, or glassmorphism.

---

## 5. Explicit Non-Goals (Out of Scope for M1–M4 MVP)

Do **not** implement the following until later milestones (M5+) are explicitly approved:
- Chrome individual browser tab capture (requires dedicated Chrome extension / `chrome.tabCapture`).
- Audio capture or system-audio forwarding.
- Multiple simultaneous source captures.
- Remote control (mouse/keyboard) of the sender PC.
- Internet / WAN streaming, STUN/TURN infrastructure, cloud accounts, or analytics.
- Recording to disk.
- Mobile receiver apps.
- Direct HDMI input into a laptop without an external HDMI capture card.
- Classroom roster, student management, or RBAC permissions.
- Windows installer packaging (deferred until core prototype is validated).

---

## 6. Milestone Acceptance Criteria

### M0 — Repository & Technical Feasibility Review
- Existing environment and repository state documented.
- Technical risks and unresolved assumptions documented.
- Required project documentation suite created.
- Smallest viable M1 plan proposed and approved before coding begins.

### M1 — Desktop Capture Prototype
1. App launches cleanly on Windows 11.
2. User can enumerate available screen sources.
3. User can enumerate available window sources (excluding ScreenFlow's own control window).
4. User can select a Chrome window and preview it live.
5. User can switch to another application window and preview updates cleanly.
6. User can stop capture and confirm the stream/tracks are inactive (no OS capture border/indicator).
7. Repeated start/stop cycles create zero duplicate streams and no steady resource growth.
8. Closing the captured source window triggers an explicit source-ended/error state without silently capturing another source.
9. No projection window or network streaming code is included in M1.

### M2–M4 High-Level Gates
- **M2 (Local Projection):** Control window stays usable on primary display while only the selected source renders fullscreen on secondary display.
- **M3 (LAN Streaming):** Second computer on same LAN views the selected source with stable playback and clean disconnect handling.
- **M4 (Hybrid Output):** Single capture session simultaneously drives local projection and LAN streaming with independent output toggles.
