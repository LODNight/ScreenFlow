import type { Display } from 'electron'
import type { DisplayInfo } from '../../shared/types'

export type RawDisplay = Pick<Display, 'id' | 'bounds' | 'scaleFactor'> & { label?: string }

/** Normalizes Electron Display objects into serializable DisplayInfo, primary first. */
export function normalizeDisplays(displays: readonly RawDisplay[], primaryId: number): DisplayInfo[] {
  const sorted = [...displays].sort((a, b) => {
    if (a.id === primaryId) return -1
    if (b.id === primaryId) return 1
    return a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y
  })

  return sorted.map((d, index) => {
    const isPrimary = d.id === primaryId
    const baseName = d.label?.trim() || `Display ${index + 1}`
    return {
      id: String(d.id),
      label: isPrimary ? `${baseName} (Primary)` : baseName,
      bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
      scaleFactor: d.scaleFactor,
      isPrimary
    }
  })
}

/** Prefers the first secondary display; falls back to primary if only one display exists. */
export function pickDefaultProjectionDisplay(displays: readonly DisplayInfo[]): DisplayInfo | null {
  return displays.find((d) => !d.isPrimary) ?? displays[0] ?? null
}
