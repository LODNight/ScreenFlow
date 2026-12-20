import { CaptureError } from '@shared/errors'
import type { ProjectionWindowState, ScreenFlowApi } from '@shared/ipc'

export type DirectProjectionBridge = Pick<
  ScreenFlowApi,
  'openProjection' | 'closeProjection' | 'onProjectionState'
>

export interface ProjectionClosedEvent {
  reason: 'closed' | 'display-removed'
}

export interface ProjectionPlaybackStats {
  videoWidth: number
  videoHeight: number
  totalFrames: number
  droppedFrames: number
}

export interface ProjectionOutputPort {
  start(displayId: string, stream: MediaStream): Promise<void>
  moveDisplay(displayId: string): Promise<void>
  updateStream(stream: MediaStream): Promise<void>
  stop(): Promise<void>
  getPlaybackStats?(): ProjectionPlaybackStats | null
  onExternalClose(cb: (event: ProjectionClosedEvent) => void): () => void
  onShortcutStatus?(cb: (registered: boolean, label: string) => void): () => void
  dispose(): void
}

const PROJECTION_FRAME_NAME = 'screenflow-projection'

/**
 * Routes the single captured MediaStream directly to a same-process frameless
 * Projection BrowserWindow via window.open() + video.srcObject (No re-encode).
 * Never stops source MediaStreamTracks (CaptureEngine owns them).
 */
export class DirectProjectionOutput implements ProjectionOutputPort {
  private child: Window | null = null
  private video: HTMLVideoElement | null = null
  private stoppingLocally = false
  private readonly closeListeners = new Set<(e: ProjectionClosedEvent) => void>()
  private readonly shortcutListeners = new Set<(registered: boolean, label: string) => void>()
  private readonly unsubState: () => void

  constructor(private readonly bridge: DirectProjectionBridge) {
    this.unsubState = bridge.onProjectionState((state) => this.handleWindowState(state))
  }

  onExternalClose(cb: (event: ProjectionClosedEvent) => void): () => void {
    this.closeListeners.add(cb)
    return () => this.closeListeners.delete(cb)
  }

  onShortcutStatus(cb: (registered: boolean, label: string) => void): () => void {
    this.shortcutListeners.add(cb)
    return () => this.shortcutListeners.delete(cb)
  }

  async start(displayId: string, stream: MediaStream): Promise<void> {
    const videoTrack = stream.getVideoTracks()[0]
    if (!videoTrack || videoTrack.readyState !== 'live') {
      throw new CaptureError('NO_VIDEO_TRACK')
    }

    this.stoppingLocally = false
    const res = await this.bridge.openProjection(displayId)
    if (!res.ok) throw new CaptureError(res.code, res.detail)

    if (!res.alreadyOpen || !this.child || this.child.closed || !this.video) {
      this.openChildDom()
    }

    await this.attachStream(stream)
  }

  async moveDisplay(displayId: string): Promise<void> {
    if (!this.child || this.child.closed) return
    const res = await this.bridge.openProjection(displayId)
    if (!res.ok) throw new CaptureError(res.code, res.detail)
  }

  async updateStream(stream: MediaStream): Promise<void> {
    if (!this.video || !this.child || this.child.closed) return
    await this.attachStream(stream)
  }

  /** Exposed for dev-only quantitative benchmark (`npm run bench`). */
  getVideoElement(): HTMLVideoElement | null {
    return this.video && this.child && !this.child.closed ? this.video : null
  }

  getPlaybackStats(): ProjectionPlaybackStats | null {
    const v = this.video
    if (!v || !this.child || this.child.closed) return null
    const q = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null
    return {
      videoWidth: v.videoWidth,
      videoHeight: v.videoHeight,
      totalFrames: q?.totalVideoFrames ?? 0,
      droppedFrames: q?.droppedVideoFrames ?? 0
    }
  }

  async stop(): Promise<void> {
    this.stoppingLocally = true
    this.cleanupDom()
    await this.bridge.closeProjection()
    this.stoppingLocally = false
  }

  dispose(): void {
    this.stoppingLocally = true
    this.cleanupDom()
    this.unsubState()
    void this.bridge.closeProjection()
  }

  private openChildDom(): void {
    this.cleanupDom()
    const child = window.open('about:blank', PROJECTION_FRAME_NAME)
    if (!child) {
      throw new CaptureError('PROJECTION_FAILED', 'Could not open projection window')
    }

    let doc: Document
    try {
      doc = child.document
      if (!doc || !doc.body) throw new Error('Empty document')
    } catch (err) {
      child.close()
      throw new CaptureError('PROJECTION_FAILED', String(err))
    }

    doc.title = 'ScreenFlow Projection'
    doc.documentElement.style.cssText = 'margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#000'
    doc.body.style.cssText = 'margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:#000;display:grid;place-items:center'

    const video = doc.createElement('video')
    video.muted = true
    video.autoplay = true
    video.playsInline = true
    video.style.cssText = 'width:100vw;height:100vh;object-fit:contain;background:#000;display:block'
    doc.body.appendChild(video)

    child.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') void this.bridge.closeProjection()
    })
    child.addEventListener('beforeunload', () => {
      video.srcObject = null
    })

    this.child = child
    this.video = video
  }

  private async attachStream(stream: MediaStream): Promise<void> {
    if (!this.video) return
    this.video.srcObject = stream
    await this.video.play().catch(() => undefined)
  }

  private cleanupDom(): void {
    if (this.video) {
      this.video.srcObject = null
      this.video = null
    }
    if (this.child && !this.child.closed) {
      this.child.close()
    }
    this.child = null
  }

  private handleWindowState(state: ProjectionWindowState): void {
    if (state.open && typeof state.shortcutRegistered === 'boolean' && state.shortcutLabel) {
      for (const cb of this.shortcutListeners) cb(state.shortcutRegistered, state.shortcutLabel)
      return
    }
    if (!state.open) {
      this.cleanupDom()
      if (!this.stoppingLocally) {
        const reason = state.reason ?? 'closed'
        for (const cb of this.closeListeners) cb({ reason })
      }
    }
  }
}
