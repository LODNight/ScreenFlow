import { appError, toAppError, type AppError } from '@shared/errors'
import type { CaptureOptions, OutputState, SessionStatus, ShareSession, ShareSource } from '@shared/types'
import type { CaptureEngine } from '../capture/captureEngine'
import type { ProjectionOutputPort } from '../projection/projectionOutput'

export interface SessionSnapshot {
  status: SessionStatus
  session: ShareSession | null
  error: AppError | null
  projectionEnabled: boolean
  projectionDisplayId: string | null
  projectionOutput: OutputState
}

const DISABLED_OUTPUT: OutputState = { enabled: false, status: 'disabled' }

/**
 * Owns share-session lifecycle state and output routing. Serializable state only;
 * live MediaStream stays in CaptureEngine. Transitions run one at a time.
 */
export class SessionManager {
  private snapshot: SessionSnapshot = {
    status: 'idle',
    session: null,
    error: null,
    projectionEnabled: false,
    projectionDisplayId: null,
    projectionOutput: DISABLED_OUTPUT
  }
  private readonly listeners = new Set<() => void>()
  private queue: Promise<void> = Promise.resolve()
  private counter = 0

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
        projectionOutput
      })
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

  /** Starts sharing `source`; if another source is being shared, switches to it. */
  start(source: ShareSource): Promise<void> {
    return this.enqueue(() => this.doStart(source))
  }

  stop(): Promise<void> {
    this.engine.stop() // cancel an in-flight start immediately
    return this.enqueue(() => this.doStop())
  }

  /** Enables/disables or moves local projection independently of capture lifecycle. */
  setProjection(enabled: boolean, displayId: string | null): Promise<void> {
    return this.enqueue(() => this.doSetProjection(enabled, displayId))
  }

  clearError(): void {
    if (this.snapshot.status === 'error') {
      this.set({ ...this.snapshot, status: 'idle', error: null })
    }
  }

  /** Synchronous teardown for window unload / app shutdown. */
  dispose(): void {
    this.projection?.dispose()
    this.engine.stop()
    this.set({
      ...this.snapshot,
      status: 'idle',
      session: null,
      error: null,
      projectionOutput: DISABLED_OUTPUT
    })
  }

  private async doStart(source: ShareSource): Promise<void> {
    const current = this.snapshot
    if (current.status === 'sharing' && current.session?.source.id === source.id && this.engine.getStream()) return

    const wasProjecting = current.status === 'sharing' && current.projectionOutput.status === 'active'
    if (wasProjecting) await this.projection?.detachTrack?.()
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
    this.set({ ...this.snapshot, status: 'starting', session, error: null, projectionOutput: initialProjection })

    try {
      const stream = await this.engine.start(source.id, this.options)
      const activeSession: ShareSession = { ...session, status: 'sharing', startedAt: this.now() }
      this.set({ ...this.snapshot, status: 'sharing', session: activeSession, error: null })

      if (this.projection && this.snapshot.projectionEnabled && this.snapshot.projectionDisplayId) {
        if (wasProjecting) {
          await this.projection.updateStream(stream)
        } else {
          await this.activateProjection(this.snapshot.projectionDisplayId, stream)
        }
      }
    } catch (err) {
      this.engine.stop()
      if (wasProjecting) await this.projection?.stop()
      const error = toAppError(err)
      const idleOutput: OutputState = { enabled: this.snapshot.projectionEnabled, status: 'disabled' }
      if (error.code === 'CANCELLED') {
        this.set({ ...this.snapshot, status: 'idle', session: null, error: null, projectionOutput: idleOutput })
      } else {
        this.set({ ...this.snapshot, status: 'error', session: null, error, projectionOutput: idleOutput })
      }
    }
  }

  private async doStop(): Promise<void> {
    if (this.snapshot.session) {
      this.set({
        ...this.snapshot,
        status: 'stopping',
        session: { ...this.snapshot.session, status: 'stopping' }
      })
    }
    await this.projection?.stop()
    this.engine.stop()
    const idleOutput: OutputState = { enabled: this.snapshot.projectionEnabled, status: 'disabled' }
    if (this.snapshot.status !== 'error') {
      this.set({ ...this.snapshot, status: 'idle', session: null, error: null, projectionOutput: idleOutput })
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
