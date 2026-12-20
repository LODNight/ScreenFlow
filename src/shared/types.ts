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
  scaleFactor: number
  isPrimary: boolean
}

export interface CaptureOptions {
  width?: number
  height?: number
  frameRate?: number
}

// Conservative default profile (spec §8): measure before raising.
export const DEFAULT_CAPTURE_OPTIONS: Required<CaptureOptions> = {
  width: 1920,
  height: 1080,
  frameRate: 30
}
