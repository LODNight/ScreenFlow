import { isValidSourceId, type PrepareCaptureResult } from '../../shared/ipc'

/**
 * Binds the next getDisplayMedia() call to exactly one user-selected source.
 * Single-use, and never falls back to a different source if the chosen one is gone.
 */
export class DisplayMediaGate<S extends { id: string }> {
  private pendingId: string | null = null

  constructor(private readonly find: (id: string) => Promise<S | undefined>) {}

  async prepare(sourceId: unknown): Promise<PrepareCaptureResult> {
    this.pendingId = null
    if (!isValidSourceId(sourceId)) return { ok: false, code: 'INVALID_SOURCE_ID' }
    if (!(await this.find(sourceId))) return { ok: false, code: 'SOURCE_NOT_FOUND' }
    this.pendingId = sourceId
    return { ok: true }
  }

  clear(): void {
    this.pendingId = null
  }

  /** Consumes the pending selection. Returns null when nothing was prepared or the source disappeared. */
  async consume(): Promise<S | null> {
    const id = this.pendingId
    this.pendingId = null
    if (!id) return null
    const source = await this.find(id)
    return source && source.id === id ? source : null
  }
}
