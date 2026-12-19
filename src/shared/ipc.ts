import type { ShareSource } from './types'
import type { ErrorCode } from './errors'

export const IPC = {
  listSources: 'sources:list',
  prepareCapture: 'capture:prepare',
  clearPendingCapture: 'capture:clear'
} as const

export type ListSourcesResult =
  | { ok: true; screens: ShareSource[]; windows: ShareSource[] }
  | { ok: false; code: ErrorCode; detail?: string }

export type PrepareCaptureResult = { ok: true } | { ok: false; code: ErrorCode }

/** The only API the renderer can reach (exposed by preload as `window.screenflow`). */
export interface ScreenFlowApi {
  listSources(): Promise<ListSourcesResult>
  prepareCapture(sourceId: string): Promise<PrepareCaptureResult>
  clearPendingCapture(): Promise<void>
}

// Electron source ids look like "screen:0:0" or "window:132456:0".
const SOURCE_ID_PATTERN = /^(screen|window):[\w-]{1,32}:\d{1,10}$/

export function isValidSourceId(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_ID_PATTERN.test(value)
}
