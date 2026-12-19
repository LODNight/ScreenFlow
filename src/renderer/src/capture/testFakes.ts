import type { PrepareCaptureResult } from '@shared/ipc'
import type { CaptureBridge } from './captureEngine'

/** Minimal MediaStreamTrack/MediaStream fakes for node-side lifecycle tests. */
export class FakeTrack {
  readyState: 'live' | 'ended' = 'live'
  kind = 'video'
  stopCalls = 0
  private listeners: Array<() => void> = []

  addEventListener(_type: 'ended', fn: () => void): void {
    this.listeners.push(fn)
  }

  stop(): void {
    this.stopCalls++
    this.readyState = 'ended' // like the real API, stop() does not fire 'ended'
  }

  /** Simulates the OS ending the capture (e.g. captured window closed). */
  endFromSource(): void {
    this.readyState = 'ended'
    for (const fn of this.listeners.splice(0)) fn()
  }
}

export class FakeStream {
  constructor(readonly tracks: FakeTrack[] = [new FakeTrack()]) {}
  getTracks(): FakeTrack[] {
    return this.tracks
  }
  getVideoTracks(): FakeTrack[] {
    return this.tracks.filter((t) => t.kind === 'video')
  }
}

export function makeBridge(result: PrepareCaptureResult = { ok: true }) {
  const calls = { prepare: [] as string[], clear: 0 }
  const bridge: CaptureBridge = {
    prepareCapture: async (id) => {
      calls.prepare.push(id)
      return result
    },
    clearPendingCapture: async () => {
      calls.clear++
    }
  }
  return { bridge, calls }
}

export function makeDisplayMedia() {
  const created: FakeStream[] = []
  let pending: Array<(s: FakeStream) => void> = []
  let deferred = false
  let failWith: Error | null = null
  const fn = async (): Promise<MediaStream> => {
    if (failWith) throw failWith
    const stream = new FakeStream()
    created.push(stream)
    if (deferred) await new Promise<FakeStream>((resolve) => pending.push(resolve))
    return stream as unknown as MediaStream
  }
  return {
    fn,
    created,
    defer: () => (deferred = true),
    release: () => {
      for (const r of pending.splice(0)) r(undefined as unknown as FakeStream)
    },
    fail: (e: Error) => (failWith = e)
  }
}
