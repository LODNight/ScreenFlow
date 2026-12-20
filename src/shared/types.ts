export type ShareSourceType = 'screen' | 'window'

export interface ShareSource {
  id: string
  type: ShareSourceType
  name: string
  thumbnailUrl?: string
  appIconUrl?: string
  displayId?: string
  appName?: string
}

export type OutputKind = 'projection' | 'network'

export type SessionStatus = 'idle' | 'starting' | 'sharing' | 'stopping' | 'error'

export interface OutputState {
  enabled: boolean
  status: 'disabled' | 'starting' | 'active' | 'error'
  errorMessage?: string
}

export interface ShareSession {
  sessionId: string
  source: ShareSource
  status: SessionStatus
  outputs: {
    projection: OutputState
    network: OutputState
  }
  startedAt?: number
  errorMessage?: string
}

export interface DisplayBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface DisplayInfo {
  id: string
  label: string
  bounds: DisplayBounds
  physicalWidth: number
  physicalHeight: number
  scaleFactor: number
  isPrimary: boolean
}

export interface CaptureOptions {
  width?: number
  height?: number
  frameRate?: number
}

// Native resolution by default for local projection (avoids 1080p downscale on 16:10 / 4K displays).
// Explicit width/height caps can still be passed per-caller (e.g. LAN streaming in M3).
export const DEFAULT_CAPTURE_OPTIONS: CaptureOptions = {
  frameRate: 60
}
