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
  projectionSignal: 'projection:signal'
} as const

export type ListSourcesResult =
  | { ok: true; screens: ShareSource[]; windows: ShareSource[] }
  | { ok: false; code: ErrorCode; detail?: string }

export type PrepareCaptureResult = { ok: true } | { ok: false; code: ErrorCode }

export type OpenProjectionResult = { ok: true; displayId: string } | { ok: false; code: ErrorCode; detail?: string }

export interface ProjectionWindowState {
  open: boolean
  displayId?: string
  reason?: 'closed' | 'display-removed'
}

export type ProjectionSignal =
  | { type: 'ready' }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidate: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null } }

/** Control window API (exposed by preload/index.ts as `window.screenflow`). */
export interface ScreenFlowApi {
  listSources(): Promise<ListSourcesResult>
  prepareCapture(sourceId: string): Promise<PrepareCaptureResult>
  clearPendingCapture(): Promise<void>
  listDisplays(): Promise<DisplayInfo[]>
  onDisplaysChanged(cb: (displays: DisplayInfo[]) => void): () => void
  openProjection(displayId: string): Promise<OpenProjectionResult>
  closeProjection(): Promise<void>
  onProjectionState(cb: (state: ProjectionWindowState) => void): () => void
  sendProjectionSignal(signal: ProjectionSignal): Promise<void>
  onProjectionSignal(cb: (signal: ProjectionSignal) => void): () => void
}

/** Minimal projection window API (exposed by preload/projection.ts as `window.projectionBridge`). */
export interface ProjectionBridgeApi {
  sendSignal(signal: ProjectionSignal): Promise<void>
  onSignal(cb: (signal: ProjectionSignal) => void): () => void
  requestClose(): Promise<void>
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

export function isValidProjectionSignal(value: unknown): value is ProjectionSignal {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (v.type === 'ready') return true
  if ((v.type === 'offer' || v.type === 'answer') && typeof v.sdp === 'string') return true
  if (v.type === 'ice' && v.candidate && typeof v.candidate === 'object') return true
  return false
}
