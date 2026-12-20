import type { DisplayInfo, ShareSource } from './types'
import type { ErrorCode } from './errors'

export const IPC = {
  listSources: 'sources:list',
  prepareCapture: 'capture:prepare',
  clearPendingCapture: 'capture:clear',
  listDisplays: 'displays:list',
  displaysChanged: 'displays:changed',
  openProjection: 'projection:open',
  closeProjection: 'projection:close',
  projectionState: 'projection:state',
  gpuCrashed: 'system:gpu-crashed'
} as const

export interface ListSourcesOptions {
  includeThumbnails?: boolean
}

export type ListSourcesResult =
  | { ok: true; screens: ShareSource[]; windows: ShareSource[] }
  | { ok: false; code: ErrorCode; detail?: string }

export type PrepareCaptureResult = { ok: true } | { ok: false; code: ErrorCode }

export type OpenProjectionResult =
  | { ok: true; displayId: string; alreadyOpen: boolean }
  | { ok: false; code: ErrorCode; detail?: string }

export interface ProjectionWindowState {
  open: boolean
  displayId?: string
  reason?: 'closed' | 'display-removed'
  shortcutRegistered?: boolean
  shortcutLabel?: string
}

/** Control window API (exposed by preload/index.ts as `window.screenflow`). */
export interface ScreenFlowApi {
  listSources(options?: ListSourcesOptions): Promise<ListSourcesResult>
  prepareCapture(sourceId: string): Promise<PrepareCaptureResult>
  clearPendingCapture(): Promise<void>
  listDisplays(): Promise<DisplayInfo[]>
  onDisplaysChanged(cb: (displays: DisplayInfo[]) => void): () => void
  openProjection(displayId: string): Promise<OpenProjectionResult>
  closeProjection(): Promise<void>
  onProjectionState(cb: (state: ProjectionWindowState) => void): () => void
  onGpuCrashed(cb: (reason: string) => void): () => void
}

// Electron source ids look like "screen:0:0" or "window:132456:0".
const SOURCE_ID_PATTERN = /^(screen|window):[\w-]{1,32}:\d{1,10}$/
const DISPLAY_ID_PATTERN = /^-?\d{1,20}$/

export function isValidSourceId(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_ID_PATTERN.test(value)
}

export function isValidDisplayId(value: unknown): value is string {
  return typeof value === 'string' && DISPLAY_ID_PATTERN.test(value)
}
