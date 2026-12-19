import { appError, toAppError, type AppError } from '@shared/errors'
import type { CaptureOptions, SessionStatus, ShareSession, ShareSource } from '@shared/types'
import type { CaptureEngine } from '../capture/captureEngine'

export interface SessionSnapshot {
  status: SessionStatus
  session: ShareSession | null
  error: AppError | null
}

const IDLE: SessionSnapshot = { status: 'idle', session: null, error: null }

/**
 * Owns share-session lifecycle state. Serializable state only; the live
 * MediaStream stays in CaptureEngine. Transitions run one at a time.
 */
export class SessionManager {
  private snapshot: SessionSnapshot = IDLE
  private readonly listeners = new Set<() => void>()
  private queue: Promise<void> = Promise.resolve()
  private counter = 0

  constructor(
    private readonly engine: CaptureEngine,
    private readonly options?: CaptureOptions,
    private readonly now: () => number = Date.now
  ) {
    engine.onEnded(() => this.set({ status: 'error', session: null, error: appError('SOURCE_ENDED') }))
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
    return this.enqueue(async () => this.doStop())
  }

  clearError(): void {
    if (this.snapshot.status === 'error') this.set(IDLE)
  }

  /** Synchronous teardown for window unload / app shutdown. */
  dispose(): void {
    this.engine.stop()
    this.set(IDLE)
  }

  private async doStart(source: ShareSource): Promise<void> {
    const current = this.snapshot
    if (current.status === 'sharing' && current.session?.source.id === source.id && this.engine.getStream()) return

    if (this.engine.getStream()) this.doStop()

    const session: ShareSession = {
      sessionId: `session-${++this.counter}`,
      source,
      status: 'starting',
      outputs: {
        projection: { enabled: false, status: 'disabled' },
        network: { enabled: false, status: 'disabled' }
      }
    }
    this.set({ status: 'starting', session, error: null })

    try {
      await this.engine.start(source.id, this.options)
      this.set({ status: 'sharing', session: { ...session, status: 'sharing', startedAt: this.now() }, error: null })
    } catch (err) {
      this.engine.stop()
      const error = toAppError(err)
      if (error.code === 'CANCELLED') this.set(IDLE)
      else this.set({ status: 'error', session: null, error })
    }
  }

  private doStop(): void {
    if (this.snapshot.session) {
      this.set({ ...this.snapshot, status: 'stopping', session: { ...this.snapshot.session, status: 'stopping' } })
    }
    this.engine.stop()
    if (this.snapshot.status !== 'error') this.set(IDLE)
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
