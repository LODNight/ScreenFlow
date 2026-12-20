import { CaptureError } from '@shared/errors'
import type { ScreenFlowApi } from '@shared/ipc'
import { DEFAULT_CAPTURE_OPTIONS, type CaptureOptions } from '@shared/types'

export type CaptureBridge = Pick<ScreenFlowApi, 'prepareCapture' | 'clearPendingCapture'>
export type DisplayMediaFn = (constraints: DisplayMediaStreamOptions) => Promise<MediaStream>

/**
 * Owns the single live MediaStream. Runtime media never leaves this class
 * except via getStream(), and every exit path stops all tracks.
 */
export class CaptureEngine {
  private stream: MediaStream | null = null
  private generation = 0
  private readonly endedListeners = new Set<() => void>()
  private lastCaptureMs = { prepareMs: 0, getDisplayMediaMs: 0 }

  getLastTimings(): { prepareMs: number; getDisplayMediaMs: number } {
    return { ...this.lastCaptureMs }
  }

  constructor(
    private readonly bridge: CaptureBridge,
    private readonly getDisplayMedia: DisplayMediaFn
  ) {}

  getStream(): MediaStream | null {
    return this.stream
  }

  /** Live tracks held by the engine (0 when idle). Used for leak diagnostics. */
  liveTrackCount(): number {
    return this.stream?.getTracks().filter((t) => t.readyState === 'live').length ?? 0
  }

  /** Fires when the captured source ends on its own (window closed, display removed...). */
  onEnded(listener: () => void): () => void {
    this.endedListeners.add(listener)
    return () => this.endedListeners.delete(listener)
  }

  async start(sourceId: string, options: CaptureOptions = DEFAULT_CAPTURE_OPTIONS): Promise<MediaStream> {
    if (this.stream) throw new CaptureError('ALREADY_CAPTURING')
    const gen = ++this.generation

    const tPrep = performance.now()
    const prepared = await this.bridge.prepareCapture(sourceId)
    this.lastCaptureMs.prepareMs = Math.round((performance.now() - tPrep) * 10) / 10
    if (!prepared.ok) throw new CaptureError(prepared.code)
    if (gen !== this.generation) {
      await this.bridge.clearPendingCapture()
      throw new CaptureError('CANCELLED')
    }

    let stream: MediaStream
    const tGdm = performance.now()
    try {
      // Request with video: true so Chromium never rejects a window/monitor with
      // "AbortError: Invalid capture constraints"; apply conservative limits best-effort below.
      stream = await this.getDisplayMedia({ audio: false, video: true })
      this.lastCaptureMs.getDisplayMediaMs = Math.round((performance.now() - tGdm) * 10) / 10
    } catch (err) {
      await this.bridge.clearPendingCapture()
      throw mapDisplayMediaError(err)
    }

    // stop() was called while getDisplayMedia was pending: discard the late stream.
    if (gen !== this.generation) {
      stopAll(stream)
      throw new CaptureError('CANCELLED')
    }

    const track = stream.getVideoTracks()[0]
    if (!track || track.readyState !== 'live') {
      stopAll(stream)
      throw new CaptureError('NO_VIDEO_TRACK')
    }

    // Favor sharp text/slides over smooth motion under heavy 4K load.
    if ('contentHint' in track) track.contentHint = 'detail'

    if (typeof track.applyConstraints === 'function') {
      const constraints: MediaTrackConstraints = {}
      if (options.width) constraints.width = { max: options.width }
      if (options.height) constraints.height = { max: options.height }
      if (options.frameRate) constraints.frameRate = { ideal: options.frameRate, max: options.frameRate }
      if (Object.keys(constraints).length > 0) {
        await track.applyConstraints(constraints).catch(() => undefined)
      }
    }

    track.addEventListener('ended', () => this.handleTrackEnded(stream), { once: true })
    this.stream = stream
    return stream
  }

  /** Cancels any in-flight start() without touching an already-active stream. */
  cancelPendingStart(): void {
    if (!this.stream) this.generation++
  }

  /** Idempotent. Also cancels a start() that is still in flight. */
  stop(): void {
    this.generation++
    const stream = this.stream
    this.stream = null
    if (stream) stopAll(stream)
  }

  private handleTrackEnded(stream: MediaStream): void {
    if (this.stream !== stream) return // ended because we stopped it
    this.stream = null
    stopAll(stream)
    for (const listener of this.endedListeners) listener()
  }
}

function stopAll(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

function mapDisplayMediaError(err: unknown): CaptureError {
  const name = err instanceof Error ? err.name : ''
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  // Electron rejects with NotAllowedError both for real permission denial and when our
  // main-process gate refuses (source vanished between prepare and capture).
  if (name === 'NotAllowedError') return new CaptureError('PERMISSION_DENIED', detail)
  if (name === 'NotFoundError') return new CaptureError('SOURCE_NOT_FOUND', detail)
  return new CaptureError('CAPTURE_FAILED', detail)
}
