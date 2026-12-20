import { isValidSourceId, type PrepareCaptureResult } from '../../shared/ipc'

export interface GateTimings {
  prepareGetSourcesMs: number
  consumeGetSourcesMs: number
}

/**
 * Binds the next getDisplayMedia() call to exactly one user-selected source.
 * Single-use within one prepare -> consume operation (no second getSources call,
 * no time-based cache, and never falls back to a different source).
 */
export class DisplayMediaGate<S extends { id: string }> {
  private pendingSource: S | null = null
  private lastTimings: GateTimings = { prepareGetSourcesMs: 0, consumeGetSourcesMs: 0 }

  constructor(private readonly find: (id: string) => Promise<S | undefined>) {}

  getLastTimings(): GateTimings {
    return { ...this.lastTimings }
  }

  async prepare(sourceId: unknown): Promise<PrepareCaptureResult> {
    this.pendingSource = null
    this.lastTimings = { prepareGetSourcesMs: 0, consumeGetSourcesMs: 0 }
    if (!isValidSourceId(sourceId)) return { ok: false, code: 'INVALID_SOURCE_ID' }
    const t0 = performance.now()
    const found = await this.find(sourceId)
    this.lastTimings.prepareGetSourcesMs = Math.round((performance.now() - t0) * 10) / 10
    if (!found) return { ok: false, code: 'SOURCE_NOT_FOUND' }
    this.pendingSource = found
    return { ok: true }
  }

  clear(): void {
    this.pendingSource = null
  }

  /** Consumes the single-use source prepared for this operation without re-enumerating. */
  async consume(): Promise<S | null> {
    const source = this.pendingSource
    this.pendingSource = null
    this.lastTimings.consumeGetSourcesMs = 0
    return source
  }
}
