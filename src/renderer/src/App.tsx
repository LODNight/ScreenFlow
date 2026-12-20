import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { DisplayInfo, ShareSource } from '@shared/types'
import type { CaptureEngine } from './capture/captureEngine'
import type { ProjectionOutputPort } from './projection/directProjectionOutput'
import type { SessionManager } from './session/sessionManager'
import { useDisplays } from './useDisplays'
import { useSources } from './useSources'

interface Props {
  sessionManager: SessionManager
  engine: CaptureEngine
  projection: ProjectionOutputPort
}

export function App({ sessionManager, engine, projection }: Props) {
  const snap = useSyncExternalStore(sessionManager.subscribe, sessionManager.getSnapshot)
  const [pickerHovered, setPickerHovered] = useState(false)
  const sources = useSources(pickerHovered)
  const displays = useDisplays()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [chosenDisplayId, setTargetDisplayId] = useState<string | null>(null)
  // Derived, not synced via effect: fall back to the first secondary display when the choice is gone.
  const targetDisplayId = displays.some((d) => d.id === chosenDisplayId)
    ? chosenDisplayId
    : ((displays.find((d) => !d.isPrimary) ?? displays[0])?.id ?? null)

  const all = [...sources.screens, ...sources.windows]
  const selected = all.find((s) => s.id === selectedId) ?? null
  const active = snap.status === 'starting' || snap.status === 'sharing'
  const sharedId = active ? snap.session?.source.id : undefined
  const stream = snap.status === 'sharing' ? sessionManager.getStream() : null
  const isFeedbackLoop =
    snap.projectionEnabled &&
    !!selected &&
    selected.type === 'screen' &&
    !!selected.displayId &&
    selected.displayId === targetDisplayId

  // A source that ended is gone from the OS list; refresh so the UI does not offer it again.
  const refreshSources = sources.refresh
  const errorCode = snap.error?.code
  useEffect(() => {
    if (errorCode === 'SOURCE_ENDED' || errorCode === 'SOURCE_NOT_FOUND') refreshSources()
  }, [errorCode, refreshSources])

  const onSelect = (source: ShareSource) => {
    setSelectedId(source.id)
    if (active) void sessionManager.start(source) // switch the live share
  }

  const onStart = () => {
    if (selected) void sessionManager.start(selected)
  }

  const onToggleProjection = () => {
    const nextEnabled = !snap.projectionEnabled
    void sessionManager.setProjection(nextEnabled, targetDisplayId)
  }

  const onChangeDisplay = (nextDisplayId: string) => {
    setTargetDisplayId(nextDisplayId)
    if (snap.projectionEnabled) {
      void sessionManager.setProjection(true, nextDisplayId)
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="brand">ScreenFlow</h1>
        <StatusPill status={snap.status} name={snap.session?.source.name} projecting={snap.projectionOutput.status === 'active'} />
        <div className="topbar-actions">
          {active && (
            <button type="button" className="btn btn-danger" onClick={() => void sessionManager.stop()}>
              Stop Sharing
            </button>
          )}
        </div>
      </header>

      <div className="layout">
        <aside
          className="sources"
          aria-label="Sources"
          onMouseEnter={() => setPickerHovered(true)}
          onMouseLeave={() => setPickerHovered(false)}
        >
          <div className="sources-head">
            <h2>Sources</h2>
            <button type="button" className="btn btn-ghost" onClick={sources.refresh} disabled={sources.loading}>
              {sources.loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {sources.error && (
            <p className="inline-error" role="alert">
              {sources.error.message}
            </p>
          )}
          <SourceGroup
            title="Screens"
            items={sources.screens}
            selectedId={selectedId}
            sharedId={sharedId}
            projectionDisplayId={snap.projectionEnabled ? targetDisplayId : null}
            onSelect={onSelect}
          />
          <SourceGroup title="Windows" items={sources.windows} selectedId={selectedId} sharedId={sharedId} onSelect={onSelect} />
        </aside>

        <main className="stage">
          {snap.error && (
            <div className="banner" role="alert">
              <span>{snap.error.message}</span>
              <div className="banner-actions">
                {snap.lastSource && (
                  <button type="button" className="btn btn-primary" onClick={() => void sessionManager.start(snap.lastSource!)}>
                    Restore Sharing
                  </button>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => sessionManager.clearError()}>
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <Preview stream={stream} selected={selected} starting={snap.status === 'starting'} switching={snap.switching} />

          <OutputPanel
            displays={displays}
            targetDisplayId={targetDisplayId}
            enabled={snap.projectionEnabled}
            status={snap.projectionOutput.status}
            errorMessage={snap.projectionOutput.errorMessage}
            shortcutWarning={snap.shortcutWarning}
            feedbackLoopWarning={isFeedbackLoop}
            onToggle={onToggleProjection}
            onSelectDisplay={onChangeDisplay}
          />

          <div className="controls">
            <div className="controls-info">
              <span className="label">Selected</span>
              <span className="value">{selected?.name ?? 'Nothing selected'}</span>
            </div>
            {active ? (
              <button type="button" className="btn btn-danger" onClick={() => void sessionManager.stop()}>
                Stop Sharing
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={onStart} disabled={!selected}>
                Start Sharing
              </button>
            )}
          </div>

          <Diagnostics stream={stream} liveTracks={engine.liveTrackCount()} projection={projection} projecting={snap.projectionOutput.status === 'active'} />
        </main>
      </div>
    </div>
  )
}

function OutputPanel({
  displays,
  targetDisplayId,
  enabled,
  status,
  errorMessage,
  shortcutWarning,
  feedbackLoopWarning,
  onToggle,
  onSelectDisplay
}: {
  displays: DisplayInfo[]
  targetDisplayId: string | null
  enabled: boolean
  status: 'disabled' | 'starting' | 'active' | 'error'
  errorMessage?: string
  shortcutWarning: string | null
  feedbackLoopWarning: boolean
  onToggle: () => void
  onSelectDisplay: (id: string) => void
}) {
  const statusText =
    status === 'active'
      ? 'Projecting (Esc or Ctrl+Shift+F12 to exit)'
      : status === 'starting'
        ? 'Opening projection…'
        : status === 'error'
          ? 'Error'
          : enabled
            ? 'Armed (starts with sharing)'
            : 'Off'

  return (
    <section className="output-panel" aria-label="Local Projection Output">
      <div className="output-row">
        <div className="output-meta">
          <span className="output-title">Local Projection</span>
          <span className={`output-status output-status-${status}`}>{statusText}</span>
        </div>

        <div className="output-controls">
          <label className="sr-only" htmlFor="projection-display">
            Target display
          </label>
          <select
            id="projection-display"
            className="select"
            value={targetDisplayId ?? ''}
            onChange={(e) => onSelectDisplay(e.target.value)}
            disabled={displays.length === 0}
          >
            {displays.length === 0 ? (
              <option value="">No displays detected</option>
            ) : (
              displays.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label} — {d.physicalWidth}×{d.physicalHeight} @ {Math.round(d.scaleFactor * 100)}%
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            className={`btn ${enabled ? 'btn-toggle-on' : 'btn-ghost'}`}
            aria-pressed={enabled}
            onClick={onToggle}
            disabled={!targetDisplayId}
          >
            {enabled ? 'Projection: On' : 'Projection: Off'}
          </button>
        </div>
      </div>

      {feedbackLoopWarning && (
        <p className="inline-error" role="status">
          Warning: You are capturing the same display that Local Projection is targeting. Choose a different display or an application window to avoid mirror-loop lag.
        </p>
      )}
      {shortcutWarning && (
        <p className="inline-error" role="status">
          {shortcutWarning}
        </p>
      )}
      {errorMessage && (
        <p className="inline-error" role="alert">
          {errorMessage}
        </p>
      )}
    </section>
  )
}

function StatusPill({ status, name, projecting }: { status: string; name?: string; projecting: boolean }) {
  const suffix = projecting ? ' · Projecting' : ''
  const label =
    status === 'sharing'
      ? `Live — ${name ?? ''}${suffix}`
      : status === 'starting'
        ? 'Starting…'
        : status === 'stopping'
          ? 'Stopping…'
          : status === 'error'
            ? 'Stopped (error)'
            : 'Not sharing'
  return (
    <div className={`pill pill-${status}`} role="status" aria-live="polite">
      <span className="dot" aria-hidden="true" />
      <span className="pill-text">{label}</span>
    </div>
  )
}

interface GroupProps {
  title: string
  items: ShareSource[]
  selectedId: string | null
  sharedId?: string
  projectionDisplayId?: string | null
  onSelect: (s: ShareSource) => void
}

function SourceGroup({ title, items, selectedId, sharedId, projectionDisplayId, onSelect }: GroupProps) {
  return (
    <section className="group">
      <h3>
        {title} <span className="count">{items.length}</span>
      </h3>
      {items.length === 0 ? (
        <p className="empty">No {title.toLowerCase()} found.</p>
      ) : (
        <ul className="grid">
          {items.map((s) => {
            const isProjTarget = !!projectionDisplayId && s.type === 'screen' && s.displayId === projectionDisplayId
            return (
              <li key={s.id}>
                <button
                  type="button"
                  className={`card${s.id === selectedId ? ' selected' : ''}`}
                  aria-pressed={s.id === selectedId}
                  onClick={() => onSelect(s)}
                  title={s.name}
                >
                  <div className="thumb">
                    {s.thumbnailUrl ? <img src={s.thumbnailUrl} alt="" /> : <span className="thumb-empty">No preview</span>}
                    {s.id === sharedId && <span className="live-tag">LIVE</span>}
                    {isProjTarget && <span className="proj-tag">PROJECTING</span>}
                  </div>
                  <div className="card-name">
                    {s.appIconUrl && <img className="icon" src={s.appIconUrl} alt="" />}
                    <span>{s.name}</span>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Preview({
  stream,
  selected,
  starting,
  switching
}: {
  stream: MediaStream | null
  selected: ShareSource | null
  starting: boolean
  switching: boolean
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const keepVideoMounted = !!stream || switching

  useEffect(() => {
    const video = ref.current
    if (!video) return
    if (stream) {
      video.srcObject = stream
      void video.play().catch(() => undefined)
    } else if (!switching) {
      video.srcObject = null
    }
  }, [stream, switching])

  if (keepVideoMounted) {
    return (
      <div className="preview">
        <video ref={ref} autoPlay muted playsInline aria-label="Live preview of the shared source" />
        {switching && <span className="switching-badge">Switching…</span>}
      </div>
    )
  }

  return (
    <div className="preview preview-idle">
      {starting ? (
        <p>Starting capture…</p>
      ) : selected?.thumbnailUrl ? (
        <figure>
          <img src={selected.thumbnailUrl} alt={`Snapshot of ${selected.name}`} />
          <figcaption>Snapshot — not live. Press Start Sharing to begin.</figcaption>
        </figure>
      ) : (
        <p>{selected ? 'No snapshot available (window may be minimized or GPU-rendered).' : 'Choose a screen or window to share.'}</p>
      )}
    </div>
  )
}

function Diagnostics({
  stream,
  liveTracks,
  projection,
  projecting
}: {
  stream: MediaStream | null
  liveTracks: number
  projection: ProjectionOutputPort
  projecting: boolean
}) {
  const settings = stream?.getVideoTracks()[0]?.getSettings()
  const projStats = projecting ? projection.getPlaybackStats?.() : null

  useEffect(() => {
    const s = stream?.getVideoTracks()[0]?.getSettings()
    if (s) console.info('[ScreenFlow] capture settings', s)
  }, [stream])

  return (
    <footer className="diag" aria-label="Capture diagnostics">
      <span>Live tracks: {liveTracks}</span>
      {settings && (
        <span>
          Capture: {settings.width}×{settings.height} @ {Math.round(settings.frameRate ?? 0)} fps
        </span>
      )}
      {projStats && projStats.videoWidth > 0 && (
        <span>
          Projection: {projStats.videoWidth}×{projStats.videoHeight} (dropped: {projStats.droppedFrames})
        </span>
      )}
    </footer>
  )
}
