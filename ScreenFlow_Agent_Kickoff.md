# ScreenFlow --- Agent Kickoff Specification

> **Purpose:** Build a Windows desktop application for flexible screen
> sharing, with simultaneous local projection (HDMI / secondary display)
> and network streaming (LAN).
>
> **Instruction to the coding agent:** Treat this document as the
> initial product and engineering contract. First inspect the existing
> repository and environment. Do not immediately implement the entire
> product. Establish a sound foundation, validate the riskiest technical
> assumptions, and deliver only the first milestone unless the user
> explicitly approves further work.

------------------------------------------------------------------------

## 1. Product vision

ScreenFlow lets a user choose exactly what to share, rather than relying
on Windows display modes such as `Win + P`.

The user should eventually be able to select:

-   An entire display.
-   A specific application window.
-   A specific browser tab (initially Chrome, through a dedicated
    browser integration).
-   A future external capture source, such as an HDMI capture card.

The selected source can be routed to one or both destinations:

1.  **Local projection:** show the selected content on a projector or
    secondary monitor connected to the sender PC.
2.  **Network receiver:** stream the selected content to one or more
    computers on the same local network.

The core architectural principle is:

> **One selected source and one capture session should feed multiple
> independent outputs.**

The user must be able to enable or disable each output independently.
Changing an output must not unnecessarily restart the source capture.

### Primary use case

A teacher connects a projector to their Windows laptop using HDMI. They
open ScreenFlow, select a Chrome window or a presentation, and send that
content to the projector. At the same time, they can stream the same
content over the local network to another computer. The teacher keeps
the ScreenFlow controls on their primary display while the audience sees
only the shared content.

------------------------------------------------------------------------

## 2. Product goals

### Must achieve

-   Windows desktop application.
-   Clear source selection and preview before sharing.
-   Capture a selected display or application window.
-   Detect connected displays and select a projection target.
-   Separate the control interface from the projection view.
-   Support a session model that can route one source to local
    projection, network streaming, or both.
-   Keep capture, projection, and network transport as separate modules.
-   Show clear sharing state and provide an immediate Stop action.
-   Avoid capturing the ScreenFlow control window when another source is
    selected.
-   Work on a local network without requiring a cloud account or cloud
    media server.

### Explicitly out of scope for the first milestone

-   Chrome tab capture.
-   Audio capture or system-audio forwarding.
-   Multiple simultaneous source captures.
-   Remote control of the sender PC.
-   Internet / WAN streaming.
-   Cloud accounts, cloud relay, user registration, analytics.
-   Recording to disk.
-   Mobile applications.
-   HDMI input directly into the PC without a capture card.
-   Advanced classroom roster, student management, or permissions.

Do not implement out-of-scope features "for completeness".

------------------------------------------------------------------------

## 3. Target platform and technology direction

Use the following as the preferred baseline, but inspect the repository
before changing dependencies or scaffolding.

  -----------------------------------------------------------------------
  Area                                Preferred direction
  ----------------------------------- -----------------------------------
  Desktop shell                       Electron

  UI                                  React + TypeScript

  Build tooling                       Vite or a maintained Electron +
                                      Vite template

  Desktop source discovery            Electron `desktopCapturer`

  Display discovery                   Electron `screen` API

  Local projection                    Separate Electron `BrowserWindow`
                                      positioned on the selected display

  Network media                       WebRTC

  Signaling                           WebSocket

  Shared contracts                    TypeScript types in a shared
                                      package/module

  State management                    React state or Zustand; keep state
                                      management lightweight

  Packaging                           Windows installer only after the
                                      prototype works
  -----------------------------------------------------------------------

Do not add FFmpeg, a native addon, a database, or a backend framework
unless a demonstrated requirement justifies it.

### Important capture distinctions

-   `desktopCapturer` can enumerate screen and window sources. It does
    **not** provide a universal list of individual browser tabs.
-   Browser-tab sharing is a separate integration, likely requiring a
    Chrome extension using `chrome.tabCapture` or a browser-supported
    tab-sharing flow. Treat it as a later milestone.
-   A normal HDMI port on a laptop is generally an output, not an input.
    Local projection uses the PC's normal display output. Receiving HDMI
    from another device requires a compatible HDMI capture device.
-   Display enumeration and screen capture are separate concerns. Do not
    assume that selecting a display for projection automatically selects
    it as a capture source.

------------------------------------------------------------------------

## 4. High-level architecture

Use a modular monolith for the Windows sender application, with a
separately deployable receiver client. Keep module boundaries explicit
without creating unnecessary microservices.

``` text
                         WINDOWS SENDER PC
┌──────────────────────────────────────────────────────────────────┐
│                         ScreenFlow Desktop                       │
│                                                                  │
│  ┌──────────────────┐       ┌─────────────────────────────────┐  │
│  │ Control UI       │──────▶│ Session Manager                 │  │
│  │ React            │       │ Owns session state and routing  │  │
│  └──────────────────┘       └───────────────┬─────────────────┘  │
│                                             │                    │
│  ┌──────────────────┐                       ▼                    │
│  │ Source Manager  │──────▶ Capture Engine                       │
│  │ Screen / Window  │          │                                 │
│  └──────────────────┘          ▼                                 │
│                           Media Stream                            │
│                                │                                 │
│                 ┌──────────────┴──────────────┐                  │
│                 ▼                             ▼                  │
│       ┌──────────────────┐          ┌──────────────────┐         │
│       │ Projection       │          │ Streaming        │         │
│       │ Output           │          │ Output           │         │
│       └────────┬─────────┘          └────────┬─────────┘         │
└────────────────┼────────────────────────────┼────────────────────┘
                 │                            │
                 ▼                            ▼
       HDMI / Secondary display       LAN / WebRTC receivers
```

### Module responsibilities

#### A. Source Manager

-   Discover available screen and window sources.
-   Normalize source metadata into a shared `ShareSource` type.
-   Provide thumbnails where available.
-   Keep source discovery separate from capture startup.
-   Handle source disappearance and capture failure.
-   Do not claim browser-tab support until the extension or tab-capture
    integration exists.

#### B. Capture Engine

-   Start and stop capture for a selected source.
-   Apply capture constraints such as resolution and frame rate where
    supported.
-   Expose a clear lifecycle and typed errors.
-   Detect when the source ends or becomes unavailable.
-   Ensure tracks are stopped when a session ends.
-   Avoid leaking media tracks or keeping capture active after Stop.

#### C. Media / Output Routing

-   Represent the captured media as a source stream.
-   Allow independent output states: projection and network.
-   Avoid duplicating capture work for each output.
-   Keep transport-specific code out of the UI.
-   Document how media is handed between Electron renderer processes. A
    `MediaStream` should not be assumed to be directly serializable
    through Electron IPC. Validate a safe approach before implementing
    cross-window routing.
-   Prefer a simple, testable implementation over premature native media
    infrastructure.

#### D. Projection Manager

-   Enumerate connected displays using Electron's screen APIs.
-   Let the user select a target display.
-   Open a dedicated projection window on the selected display.
-   Render only the shared content in the projection window; do not
    expose controls, menus, or private desktop content.
-   Support fullscreen and a safe return/close path.
-   Handle display disconnect, resolution change, and target display
    disappearance.
-   Keep the control window on the primary display unless the user
    chooses otherwise.

#### E. Streaming Manager

-   Use WebRTC for media transport.
-   Use WebSocket only for signaling and session coordination, not as
    the video transport.
-   Start with one sender and one receiver.
-   Support a LAN-first connection flow.
-   Show connection states such as waiting, connecting, connected,
    reconnecting, and disconnected.
-   Handle receiver departure without stopping the sender's local
    projection.
-   Do not add internet traversal, TURN infrastructure, or cloud
    services in the MVP.

#### F. Session Manager

Own the lifecycle of a share session and route state. It should not
perform capture or encode video itself.

#### G. Receiver

-   Initially a lightweight web receiver or desktop receiver.
-   Connect to the sender on the same LAN.
-   Display the incoming stream.
-   Show sender/session identity and connection state.
-   Provide a clear disconnect action.
-   Do not expose sender-side controls to the receiver.

------------------------------------------------------------------------

## 5. Core domain contracts

Start with small, explicit types. Adapt names to repository conventions
if needed.

``` ts
export type ShareSourceType = "screen" | "window";

export interface ShareSource {
  id: string;
  type: ShareSourceType;
  name: string;
  thumbnailUrl?: string;
  displayId?: string;
  appName?: string;
}

export type OutputKind = "projection" | "network";

export type SessionStatus =
  | "idle"
  | "starting"
  | "sharing"
  | "stopping"
  | "error";

export interface OutputState {
  enabled: boolean;
  status: "disabled" | "starting" | "active" | "error";
  errorMessage?: string;
}

export interface ShareSession {
  sessionId: string;
  source: ShareSource;
  status: SessionStatus;
  outputs: {
    projection: OutputState;
    network: OutputState;
  };
  startedAt?: number;
  errorMessage?: string;
}

export interface CaptureOptions {
  width?: number;
  height?: number;
  frameRate?: number;
}
```

The session model must support these combinations:

  Projection   Network   Expected behavior
  ------------ --------- ---------------------------------------------
  Off          Off       No output; session may be idle
  On           Off       Show selected source on projector
  Off          On        Stream selected source to receiver
  On           On        Project and stream the same selected source

Do not store a live `MediaStream` inside serializable session state.
Keep runtime media objects in the capture/media layer and expose only
safe metadata and status to the UI.

------------------------------------------------------------------------

## 6. User experience requirements

### Main control screen

The initial interface should contain:

1.  **Source selector**
    -   Screens and windows in clearly separated groups.
    -   Refresh sources action.
    -   Thumbnail preview if available.
    -   Selected source clearly indicated.
2.  **Output selector**
    -   Projection toggle.
    -   Network sharing toggle.
    -   These toggles are independent.
    -   Show selected projection display.
    -   Show receiver connection status.
3.  **Preview**
    -   Show the selected source before starting.
    -   Do not show a misleading preview if permission or capture has
        failed.
4.  **Session controls**
    -   Start Sharing.
    -   Stop Sharing.
    -   Clear active-state indicator.
    -   Show actionable errors.

### Projection window

-   Content only.
-   Black or neutral background while waiting for a source.
-   No application chrome in fullscreen mode.
-   Do not show the control UI.
-   Recover gracefully if the selected display is disconnected.

### Receiver view

-   Simple connection screen.
-   Video fills the available viewing area while preserving aspect
    ratio.
-   Connection status is visible but unobtrusive.
-   No sender controls.

### Visual direction

Use a calm, professional utility-app aesthetic. Prioritize clarity and
fast operation over decorative animation. Use a dark neutral theme if it
fits the existing project. Avoid glassmorphism-heavy UI and unnecessary
gradients.

------------------------------------------------------------------------

## 7. Milestone plan and acceptance criteria

The agent must work in milestone order. Do not begin M2 until M1
acceptance criteria are met and the user approves progression.

### M0 --- Repository and technical feasibility review

Tasks:

-   Inspect repository structure, existing code, package manager,
    scripts, and current build status.
-   Identify existing conventions and preserve working code.
-   Confirm target Windows version and Electron version.
-   Propose the smallest viable architecture for M1.
-   Identify technical risks, especially capture permissions and media
    routing between windows.
-   Write or update the project documentation listed in Section 9.
-   Do not replace the repository or perform broad refactoring.

Deliverables:

-   Repository assessment.
-   Architecture decision record.
-   M1 implementation plan.
-   List of unresolved technical assumptions.

Acceptance:

-   Existing project builds, or any pre-existing build failure is
    documented.
-   Proposed M1 scope is small and testable.
-   No unapproved large dependency or architecture change.

### M1 --- Desktop capture prototype

Implement only:

-   Main Electron application window.
-   Source discovery for screens and windows.
-   Source selection UI.
-   Preview of selected source.
-   Start and Stop capture.
-   Correct cleanup of media tracks.
-   Basic error and permission handling.

Acceptance criteria:

1.  App launches on Windows.
2.  User can list available screen sources.
3.  User can list available window sources.
4.  User can select a Chrome window and preview it.
5.  User can select another application window and preview it.
6.  User can stop capture and confirm that the stream is no longer
    active.
7.  Repeated start/stop does not create duplicate streams or steadily
    increase resource usage.
8.  The app does not silently capture a different source when the
    selected source disappears.
9.  No network streaming or projection implementation is required in M1.

Manual test matrix:

  Test                    Expected result
  ----------------------- ---------------------------------------------
  Launch app              Main window opens
  Enumerate sources       Screen and window sources appear
  Select Chrome window    Correct preview appears
  Select another window   Preview changes to selected window
  Stop capture            Preview stops and tracks are cleaned up
  Close source window     App reports source ended or capture failure
  Start/stop repeatedly   No duplicate active capture sessions

### M2 --- Local projection

Only after M1 approval:

-   Display enumeration.
-   Select target display.
-   Dedicated projection BrowserWindow.
-   Fullscreen projection.
-   Route the captured source to projection.
-   Handle display disconnection and reconfiguration.

Acceptance: the control window remains usable on the primary display
while only the selected source appears on the secondary display.

### M3 --- LAN streaming

Only after M2 approval:

-   Signaling server.
-   WebRTC sender and receiver.
-   One sender / one receiver.
-   LAN connection flow.
-   Connection status and disconnect handling.

Acceptance: a second computer on the same LAN can view the selected
source with acceptable stability.

### M4 --- Hybrid output

Only after M3 approval:

-   Projection and network output active simultaneously.
-   Independent output toggles.
-   One capture session feeds both outputs.
-   Stopping one output does not stop the other.
-   Source switching during a session, with predictable recovery.

Acceptance: one selected source appears on the projector and receiver at
the same time.

### M5 --- Advanced capabilities

Possible later features:

-   Chrome tab capture extension.
-   System audio and tab audio.
-   Multiple receivers.
-   Quality presets and adaptive bitrate.
-   Reconnection and diagnostics.
-   Optional recording.
-   HDMI capture-card input as an additional source provider.
-   Authentication and receiver access control.

These are not commitments for the MVP. Estimate them separately when the
earlier milestones have been validated.

------------------------------------------------------------------------

## 8. Non-functional requirements

### Performance

-   Do not hardcode a promise of 1080p60 on all machines.
-   Start with a conservative capture profile and measure actual
    performance.
-   Prefer hardware encoding when supported and stable.
-   Avoid unnecessary frame copies and repeated encoding.
-   Keep UI interactions responsive while capture is active.
-   Log capture and streaming performance metrics during development.

### Reliability

-   All capture tracks must be stopped on session stop and application
    shutdown.
-   Handle source closure and display topology changes.
-   Prevent duplicate sessions unless multi-session support is
    deliberately designed.
-   Errors must be visible and actionable.
-   A failed network output must not automatically stop a healthy local
    projection output.

### Security and privacy

-   Use Electron `contextIsolation: true`.
-   Keep `nodeIntegration: false` in renderer processes.
-   Use a narrow, validated preload API.
-   Do not expose arbitrary filesystem, shell, or IPC access to the
    renderer.
-   Require an explicit user action to start sharing.
-   Show an unmistakable active-sharing indicator.
-   Provide a persistent, easy-to-find Stop Sharing action.
-   Do not automatically start capture when the application launches.
-   Do not stream to unknown receivers without an explicit
    connection/approval flow.
-   Do not send screen content to cloud services in the LAN-only MVP.

------------------------------------------------------------------------

## 9. Required project documentation

Create and maintain these files:

### `PRODUCT_REQUIREMENTS.md`

-   Product vision.
-   Users and use cases.
-   Functional requirements.
-   Non-functional requirements.
-   Explicit non-goals.
-   Acceptance criteria.

### `SYSTEM_ARCHITECTURE.md`

-   Architecture diagram.
-   Module boundaries.
-   Data flow.
-   Capture lifecycle.
-   Projection and streaming output design.
-   Electron process responsibilities.
-   Known technical constraints.

### `TECHNICAL_DECISIONS.md`

Record decisions with: - Decision. - Context. - Alternatives
considered. - Reasoning. - Consequences. - Status: proposed / accepted /
superseded.

### `MODULE_REGISTRY.md`

For each module record: - Responsibility. - Public interface. -
Dependencies. - Owned files. - Tests. - Current status.

### `DEVELOPMENT_ROADMAP.md`

-   Milestones.
-   Tasks.
-   Dependencies.
-   Acceptance criteria.
-   Completion status.

### `TASK_TRACKER.md`

Track each task as: - `TODO` - `IN_PROGRESS` - `BLOCKED` - `DONE`

Do not mark a task DONE without implementation evidence and a relevant
test or manual verification result.

------------------------------------------------------------------------

## 10. Engineering workflow for the AI agent

Follow this workflow strictly:

1.  Inspect the repository before editing.
2.  Report the current state and any existing failures.
3.  Read this specification fully.
4.  Identify the smallest implementation slice.
5.  Write/update architecture and task documents before substantial
    coding.
6.  Implement one cohesive task at a time.
7.  Run type checks, lint, tests, and build commands that exist in the
    repository.
8.  Add focused tests for lifecycle and state transitions where
    practical.
9.  Manually verify Windows-specific behavior that automated tests
    cannot establish.
10. Review for leaked media tracks, unsafe IPC, and duplicate capture
    sessions.
11. Update documentation and task status.
12. Summarize changed files, test results, known limitations, and next
    recommended task.
13. Stop at the milestone approval gate.

### Git discipline

-   Do not delete or rewrite existing project history.
-   Do not force-push.
-   Do not commit secrets, local environment files, or generated user
    data.
-   Do not create a commit unless the user or repository workflow
    authorizes it.
-   Keep changes small and milestone-scoped.

### Agent reporting format

At the end of each work session, report:

``` text
MILESTONE:
STATUS:

IMPLEMENTED:
- ...

FILES CHANGED:
- ...

VALIDATION:
- Typecheck:
- Lint:
- Tests:
- Build:
- Manual checks:

KNOWN LIMITATIONS:
- ...

RISKS / BLOCKERS:
- ...

NEXT RECOMMENDED TASK:
- ...

APPROVAL REQUIRED:
- Yes / No
```

------------------------------------------------------------------------

## 11. First instruction to the agent

**Begin with M0 --- Repository and technical feasibility review.**

Do not start implementing M2--M5. Do not build the Chrome extension yet.
Do not add network streaming yet. Do not add audio capture yet.

After M0, propose the M1 implementation plan. Once the user approves,
implement M1 only.

The first proof of value is simple:

> On a Windows PC, open ScreenFlow, choose a specific application window
> such as Chrome, preview only that selected window, and stop capture
> cleanly.

If this proof is not reliable, do not build the projection or network
layers on top of it.
