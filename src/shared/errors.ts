export type ErrorCode =
  | 'INVALID_SOURCE_ID'
  | 'SOURCE_NOT_FOUND'
  | 'SOURCES_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'CAPTURE_FAILED'
  | 'NO_VIDEO_TRACK'
  | 'SOURCE_ENDED'
  | 'ALREADY_CAPTURING'
  | 'CANCELLED'
  | 'UNAUTHORIZED_SENDER'
  | 'DISPLAY_NOT_FOUND'
  | 'DISPLAY_DISCONNECTED'
  | 'PROJECTION_FAILED'

export interface AppError {
  code: ErrorCode
  message: string
}

const MESSAGES: Record<ErrorCode, string> = {
  INVALID_SOURCE_ID: 'The selected source identifier is invalid. Refresh the list and choose a source again.',
  SOURCE_NOT_FOUND: 'The selected source is no longer available. Refresh the list and choose another source.',
  SOURCES_UNAVAILABLE: 'Could not list screens and windows. Try Refresh; if it keeps failing, restart ScreenFlow.',
  PERMISSION_DENIED: 'Screen capture was denied. Check Windows privacy settings and try again.',
  CAPTURE_FAILED: 'Capture could not start for this source. Minimized, elevated (admin) or protected windows may not be capturable.',
  NO_VIDEO_TRACK: 'The source did not provide any video. Try another source.',
  SOURCE_ENDED: 'The shared source was closed or stopped providing video. Sharing has stopped.',
  ALREADY_CAPTURING: 'A capture is already active. Stop it before starting another.',
  CANCELLED: 'Capture start was cancelled.',
  UNAUTHORIZED_SENDER: 'Request rejected: it did not come from the ScreenFlow control window.',
  DISPLAY_NOT_FOUND: 'The selected projection display is no longer connected. Choose another display.',
  DISPLAY_DISCONNECTED: 'The projection display was disconnected. Local projection has stopped.',
  PROJECTION_FAILED: 'Could not start local projection on the selected display.'
}

export function appError(code: ErrorCode, detail?: string): AppError {
  return { code, message: detail ? `${MESSAGES[code]} (${detail})` : MESSAGES[code] }
}

export class CaptureError extends Error {
  constructor(readonly code: ErrorCode, detail?: string) {
    super(appError(code, detail).message)
    this.name = 'CaptureError'
  }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof CaptureError) return { code: err.code, message: err.message }
  return appError('CAPTURE_FAILED', err instanceof Error ? err.message : String(err))
}
