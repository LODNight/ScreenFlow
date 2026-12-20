import { CaptureError } from '@shared/errors'
import type { ProjectionSignal, ProjectionWindowState, ScreenFlowApi } from '@shared/ipc'

export type ProjectionBridge = Pick<
  ScreenFlowApi,
  'openProjection' | 'closeProjection' | 'onProjectionState' | 'sendProjectionSignal' | 'onProjectionSignal'
>

export interface ProjectionClosedEvent {
  reason: 'closed' | 'display-removed'
}

export interface ProjectionOutputPort {
  start(displayId: string, stream: MediaStream): Promise<void>
  moveDisplay(displayId: string): Promise<void>
  detachTrack?(): Promise<void>
  updateStream(stream: MediaStream): Promise<void>
  stop(): Promise<void>
  onExternalClose(cb: (event: ProjectionClosedEvent) => void): () => void
  dispose(): void
}

const CONNECT_TIMEOUT_MS = 8000

/**
 * Routes the single captured MediaStream from Control Renderer to the Projection
 * BrowserWindow over a local loopback RTCPeerConnection signaled via Electron IPC.
 * Never stops the source MediaStreamTracks (CaptureEngine owns them).
 */
export class LoopbackProjectionOutput implements ProjectionOutputPort {
  private pc: RTCPeerConnection | null = null
  private videoSender: RTCRtpSender | null = null
  private pendingIce: RTCIceCandidateInit[] = []
  private remoteDescriptionSet = false
  private windowOpen = false
  private windowReady = false
  private stoppingLocally = false
  private readyResolver: (() => void) | null = null
  private connectedResolver: (() => void) | null = null
  private connectedRejecter: ((err: Error) => void) | null = null
  private readonly closeListeners = new Set<(e: ProjectionClosedEvent) => void>()
  private readonly unsubSignal: () => void
  private readonly unsubState: () => void

  constructor(private readonly bridge: ProjectionBridge) {
    this.unsubSignal = bridge.onProjectionSignal((signal) => void this.handleSignal(signal))
    this.unsubState = bridge.onProjectionState((state) => this.handleWindowState(state))
  }

  onExternalClose(cb: (event: ProjectionClosedEvent) => void): () => void {
    this.closeListeners.add(cb)
    return () => this.closeListeners.delete(cb)
  }

  async start(displayId: string, stream: MediaStream): Promise<void> {
    const videoTrack = stream.getVideoTracks()[0]
    if (!videoTrack || videoTrack.readyState !== 'live') {
      throw new CaptureError('NO_VIDEO_TRACK')
    }

    this.closePeer()
    this.stoppingLocally = false

    const wasOpen = this.windowOpen
    if (!wasOpen) this.windowReady = false

    const openResult = await this.bridge.openProjection(displayId)
    if (!openResult.ok) {
      throw new CaptureError(openResult.code, openResult.detail)
    }
    this.windowOpen = true

    if (!this.windowReady) {
      await this.waitForReady()
    }

    await this.negotiate(videoTrack, stream)
  }

  async moveDisplay(displayId: string): Promise<void> {
    if (!this.windowOpen) return
    const res = await this.bridge.openProjection(displayId)
    if (!res.ok) throw new CaptureError(res.code, res.detail)
  }

  async detachTrack(): Promise<void> {
    if (this.videoSender) {
      await this.videoSender.replaceTrack(null).catch(() => undefined)
    }
  }

  async updateStream(stream: MediaStream): Promise<void> {
    const videoTrack = stream.getVideoTracks()[0]
    if (!videoTrack || videoTrack.readyState !== 'live') return
    if ('contentHint' in videoTrack) videoTrack.contentHint = 'detail'
    if (this.videoSender) {
      await this.videoSender.replaceTrack(videoTrack)
      await this.applyLoopbackEncoding(this.videoSender)
    }
  }

  async stop(): Promise<void> {
    this.stoppingLocally = true
    this.closePeer()
    if (this.windowOpen) {
      this.windowOpen = false
      this.windowReady = false
      await this.bridge.closeProjection()
    }
    this.stoppingLocally = false
  }

  dispose(): void {
    this.stoppingLocally = true
    this.closePeer()
    this.unsubSignal()
    this.unsubState()
    if (this.windowOpen) {
      this.windowOpen = false
      this.windowReady = false
      void this.bridge.closeProjection()
    }
  }

  private waitForReady(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.windowReady) {
        resolve()
        return
      }
      const timer = setTimeout(() => {
        this.readyResolver = null
        reject(new CaptureError('PROJECTION_FAILED', 'Projection window did not respond in time'))
      }, CONNECT_TIMEOUT_MS)

      this.readyResolver = () => {
        clearTimeout(timer)
        this.readyResolver = null
        resolve()
      }
    })
  }

  private async negotiate(videoTrack: MediaStreamTrack, stream: MediaStream): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: [] })
    this.pc = pc
    this.remoteDescriptionSet = false
    this.pendingIce = []

    const connected = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.connectedResolver = null
        this.connectedRejecter = null
        reject(new CaptureError('PROJECTION_FAILED', 'Loopback WebRTC connection timed out'))
      }, CONNECT_TIMEOUT_MS)

      this.connectedResolver = () => {
        clearTimeout(timer)
        this.connectedResolver = null
        this.connectedRejecter = null
        resolve()
      }
      this.connectedRejecter = (err) => {
        clearTimeout(timer)
        this.connectedResolver = null
        this.connectedRejecter = null
        reject(err)
      }
    })

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        void this.bridge.sendProjectionSignal({
          type: 'ice',
          candidate: event.candidate.toJSON()
        })
      }
    }

    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return
      if (pc.connectionState === 'connected') {
        this.connectedResolver?.()
      } else if (pc.connectionState === 'failed') {
        this.connectedRejecter?.(new CaptureError('PROJECTION_FAILED', 'Loopback peer connection failed'))
      }
    }

    if ('contentHint' in videoTrack) videoTrack.contentHint = 'detail'
    this.videoSender = pc.addTrack(videoTrack, stream)
    await this.applyLoopbackEncoding(this.videoSender)
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    if (!offer.sdp) throw new CaptureError('PROJECTION_FAILED', 'Empty SDP offer')

    await this.bridge.sendProjectionSignal({ type: 'offer', sdp: offer.sdp })
    await connected
  }

  private async handleSignal(signal: ProjectionSignal): Promise<void> {
    if (signal.type === 'ready') {
      this.windowReady = true
      this.readyResolver?.()
      return
    }

    const pc = this.pc
    if (!pc) return

    if (signal.type === 'answer') {
      await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp })
      this.remoteDescriptionSet = true
      for (const cand of this.pendingIce.splice(0)) {
        await pc.addIceCandidate(cand).catch(() => undefined)
      }
      return
    }

    if (signal.type === 'ice') {
      if (this.remoteDescriptionSet) {
        await pc.addIceCandidate(signal.candidate).catch(() => undefined)
      } else {
        this.pendingIce.push(signal.candidate)
      }
    }
  }

  private handleWindowState(state: ProjectionWindowState): void {
    this.windowOpen = state.open
    if (!state.open) {
      this.windowReady = false
      this.closePeer()
      if (!this.stoppingLocally) {
        const reason = state.reason ?? 'closed'
        for (const cb of this.closeListeners) cb({ reason })
      }
    }
  }

  private async applyLoopbackEncoding(sender: RTCRtpSender): Promise<void> {
    try {
      const params = sender.getParameters()
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}]
      }
      params.degradationPreference = 'maintain-resolution'
      params.encodings[0] = {
        ...params.encodings[0],
        maxBitrate: 12_000_000,
        maxFramerate: 30
      }
      await sender.setParameters(params)
    } catch {
      // Ignore if Chromium does not accept a parameter before negotiation completes.
    }
  }

  private closePeer(): void {
    this.connectedRejecter?.(new CaptureError('CANCELLED'))
    this.connectedResolver = null
    this.connectedRejecter = null
    this.readyResolver = null
    this.videoSender = null
    this.pendingIce = []
    this.remoteDescriptionSet = false
    if (this.pc) {
      this.pc.onicecandidate = null
      this.pc.onconnectionstatechange = null
      this.pc.close()
      this.pc = null
    }
  }
}
