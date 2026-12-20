import { appError, toAppError, type AppError } from '@shared/errors'
import type { CaptureOptions, OutputState, SessionStatus, ShareSession, ShareSource } from '@shared/types'
import type { CaptureEngine } from '../capture/captureEngine'
import type { ProjectionOutputPort } from '../projection/directProjectionOutput'

export interface SessionSnapshot {
  status: SessionStatus
  switching: boolean
  session: ShareSession | null
  lastSource: ShareSource | null
  error: AppError | null
  projectionEnabled: boolean
  projectionDisplayId: string | null
  projectionOutput: OutputState
  shortcutWarning: string | null
}

const DISABLED_OUTPUT: OutputState = { enabled: false, status: 'disabled' }

/**
 * Owns share-session lifecycle state and output routing. Serializable state only;
 * live MediaStream stays in CaptureEngine. Supports latest-wins coalescing on rapid source switches.
 */
export class SessionManager {
  private snapshot: SessionSnapshot = {
    status: 'idle',
    switching: false,
    session: null,
    lastSource: null,
    error: null,
    projectionEnabled: false,
    projectionDisplayId: null,
    projectionOutput: DISABLED_OUTPUT,
    shortcutWarning: null
  }
  private readonly listeners = new Set<() => void>()
  private queue: Promise<void> = Promise.resolve()
  private counter = 0
  private desiredSource: ShareSource | null = null
  private startInFlight = false

  constructor(
    private readonly engine: CaptureEngine,
    private readonly options?: CaptureOptions,
    private readonly now: () => number = Date.now,
    private readonly projection?: ProjectionOutputPort
  ) {
    engine.onEnded(() => {
      void this.projection?.stop()
      this.set({
        ...this.snapshot,
        status: 'error',
        switching: false,
        session: null,
        error: appError('SOURCE_ENDED'),
        projectionOutput: { enabled: this.snapshot.projectionEnabled, status: 'disabled' }
      })
    })

    projection?.onExternalClose(({ reason }) => {
      const projectionOutput: OutputState =
        reason === 'display-removed'
          ? { enabled: false, status: 'error', errorMessage: appError('DISPLAY_DISCONNECTED').message }
          : DISABLED_OUTPUT
      const session = this.snapshot.session
        ? { ...this.snapshot.session, outputs: { ...this.snapshot.session.outputs, projection: projectionOutput } }
        : null
      // Never stop the active capture when the projection output closes or disconnects.
      this.set({
        ...this.snapshot,
        session,
        projectionEnabled: false,
        projectionOutput,
        shortcutWarning: null
      })
    })

    projection?.onShortcutStatus?.((registered, label) => {
      const shortcutWarning = registered
        ? null
        : `Global exit shortcut (${label}) is already in use by another app. Use Esc on the projection display or Stop on Control.`
      this.set({ ...this.snapshot, shortcutWarning })
    })
  }

  getSnapshot = (): SessionSnapshot => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getStream(): MediaStream | null {
    return this.engine.getStream()
  }

  /**
   * Starts sharing `source`; if another source is being shared or starting,
   * coalesces rapid switches (latest-wins) and cancels any in-flight intermediate start.
   */
  start(source: ShareSource): Promise<void> {
    this.desiredSource = source
    if (this.startInFlight) {
      this.engine.cancelPendingStart()
    }
    return this.enqueue(() => this.doStart(source))
  }

  stop(): Promise<void> {
    this.desiredSource = null
    this.engine.stop() // cancel an in-flight start immediately
    return this.enqueue(() => this.doStop())
  }

  /** Enables/disables or moves local projection independently of capture lifecycle. */
  setProjection(enabled: boolean, displayId: string | null): Promise<void> {
    return this.enqueue(() => this.doSetProjection(enabled, displayId))
  }

  /** Called when Electron reports a GPU process crash (`child-process-gone`). */
  handleGpuCrash(reason: string): void {
    void this.projection?.stop()
    this.engine.stop()
    this.set({
      ...this.snapshot,
      status: 'error',
      switching: false,
      session: null,
      error: appError('CAPTURE_FAILED', `GPU process restarted (${reason}). Click Restore Sharing to resume.`),
      projectionOutput: { enabled: this.snapshot.projectionEnabled, status: 'disabled' }
    })
  }

  clearError(): void {
    if (this.snapshot.status === 'error') {
      this.set({ ...this.snapshot, status: 'idle', error: null })
    }
  }

  /** Synchronous teardown for window unload / app shutdown. */
  dispose(): void {
    this.desiredSource = null
    this.projection?.dispose()
    this.engine.stop()
    this.set({
      ...this.snapshot,
      status: 'idle',
      switching: false,
      session: null,
      error: null,
      projectionOutput: DISABLED_OUTPUT,
      shortcutWarning: null
    })
  }

  private async doStart(source: ShareSource): Promise<void> {
    // Latest-wins: skip superseded intermediate switch requests (e.g. B in rapid A -> B -> C).
    if (this.desiredSource && this.desiredSource.id !== source.id) return

    const current = this.snapshot
    if (current.status === 'sharing' && current.session?.source.id === source.id && this.engine.getStream()) return

    const wasSharing = current.status === 'sharing' && !!this.engine.getStream()
    const wasProjecting = current.status === 'sharing' && current.projectionOutput.status === 'active'
    if (this.engine.getStream()) this.engine.stop()

    const initialProjection: OutputState = wasProjecting
      ? current.projectionOutput
      : { enabled: current.projectionEnabled, status: 'disabled' }

    const session: ShareSession = {
      sessionId: `session-${++this.counter}`,
      source,
      status: 'starting',
      outputs: {
        projection: initialProjection,
        network: DISABLED_OUTPUT
      }
    }
    this.set({
      ...this.snapshot,
      status: 'starting',
      switching: wasSharing,
      session,
      lastSource: source,
      error: null,
      projectionOutput: initialProjection
    })

    this.startInFlight = true
    try {
      const stream = await this.engine.start(source.id, this.options)
      this.startInFlight = false

      // Another source was requested right as this one resolved: discard immediately and let the newer one run.
      if (this.desiredSource && this.desiredSource.id !== source.id) {
        this.engine.stop()
        return
      }

      const activeSession: ShareSession = { ...session, status: 'sharing', startedAt: this.now() }
      this.set({ ...this.snapshot, status: 'sharing', switching: false, session: activeSession, lastSource: source, error: null })

      if (this.projection && this.snapshot.projectionEnabled && this.snapshot.projectionDisplayId) {
        if (wasProjecting) {
          await this.projection.updateStream(stream)
        } else {
          await this.activateProjection(this.snapshot.projectionDisplayId, stream)
        }
      }
    } catch (err) {
      this.startInFlight = false
      this.engine.stop()
      const error = toAppError(err)
      // If superseded by a newer source (whether cancelled or rejected), let the newer source proceed without flashing an error.
      if (this.desiredSource && this.desiredSource.id !== source.id) {
        return
      }
      if (wasProjecting) await this.projection?.stop()
      const idleOutput: OutputState = { enabled: this.snapshot.projectionEnabled, status: 'disabled' }
      if (error.code === 'CANCELLED') {
        this.set({ ...this.snapshot, status: 'idle', switching: false, session: null, error: null, projectionOutput: idleOutput })
      } else {
        this.set({ ...this.snapshot, status: 'error', switching: false, session: null, error, projectionOutput: idleOutput })
      }
    }
  }

  private async doStop(): Promise<void> {
    if (this.snapshot.session) {
      this.set({
        ...this.snapshot,
        status: 'stopping',
        switching: false,
        session: { ...this.snapshot.session, status: 'stopping' }
      })
    }
    await this.projection?.stop()
    this.engine.stop()
    const idleOutput: OutputState = { enabled: this.snapshot.projectionEnabled, status: 'disabled' }
    if (this.snapshot.status !== 'error') {
      this.set({ ...this.snapshot, status: 'idle', switching: false, session: null, error: null, projectionOutput: idleOutput, shortcutWarning: null })
    }
  }

  private async doSetProjection(enabled: boolean, displayId: string | null): Promise<void> {
    const prevDisplay = this.snapshot.projectionDisplayId
    const wasActive = this.snapshot.projectionOutput.status === 'active'
    const stream = this.engine.getStream()

    this.set({ ...this.snapshot, projectionEnabled: enabled, projectionDisplayId: displayId })

    if (!this.projection || this.snapshot.status !== 'sharing' || !stream) {
      const idleOut: OutputState = { enabled, status: 'disabled' }
      this.setProjectionOutput(idleOut)
      return
    }

    if (!enabled || !displayId) {
      await this.projection.stop()
      this.setProjectionOutput(DISABLED_OUTPUT)
      return
    }

    if (wasActive && prevDisplay !== displayId) {
      try {
        await this.projection.moveDisplay(displayId)
        this.setProjectionOutput({ enabled: true, status: 'active' })
      } catch (err) {
        this.setProjectionOutput({ enabled: true, status: 'error', errorMessage: toAppError(err).message })
      }
      return
    }

    if (!wasActive) {
      await this.activateProjection(displayId, stream)
    }
  }

  private async activateProjection(displayId: string, stream: MediaStream): Promise<void> {
    if (!this.projection) return
    this.setProjectionOutput({ enabled: true, status: 'starting' })
    try {
      await this.projection.start(displayId, stream)
      this.setProjectionOutput({ enabled: true, status: 'active' })
    } catch (err) {
      const error = toAppError(err)
      if (error.code !== 'CANCELLED') {
        this.setProjectionOutput({ enabled: true, status: 'error', errorMessage: error.message })
      }
    }
  }

  private setProjectionOutput(projectionOutput: OutputState): void {
    const session = this.snapshot.session
      ? { ...this.snapshot.session, outputs: { ...this.snapshot.session.outputs, projection: projectionOutput } }
      : null
    this.set({ ...this.snapshot, session, projectionOutput })
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task)
    this.queue = run.catch(() => undefined)
    return run
  }

  private set(next: SessionSnapshot): void {
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}
