import { describe, expect, it } from 'vitest'
import { normalizeDisplays, pickDefaultProjectionDisplay, type RawDisplay } from './displayManager'

const primary: RawDisplay = { id: 10, label: 'Built-in Display', bounds: { x: 0, y: 0, width: 1536, height: 960 }, scaleFactor: 1.25 }
const projector: RawDisplay = { id: 20, label: 'HDMI Projector', bounds: { x: 1536, y: 0, width: 1280, height: 720 }, scaleFactor: 3 }
const unnamed: RawDisplay = { id: 30, bounds: { x: -1280, y: 0, width: 1280, height: 720 }, scaleFactor: 1 }

describe('displayManager', () => {
  it('places primary first, computes physical dimensions, and labels secondary displays cleanly', () => {
    const list = normalizeDisplays([projector, primary, unnamed], 10)
    expect(list.map((d) => d.id)).toEqual(['10', '30', '20'])
    expect(list[0]!.isPrimary).toBe(true)
    expect(list[0]!.label).toBe('Built-in Display (Primary)')
    expect(list[0]!.physicalWidth).toBe(1920)
    expect(list[0]!.physicalHeight).toBe(1200)
    expect(list[1]!.label).toBe('Display 2')
    expect(list[2]!.label).toBe('HDMI Projector')
    expect(list[2]!.physicalWidth).toBe(3840)
    expect(list[2]!.physicalHeight).toBe(2160)
  })

  it('picks a secondary display by default when available', () => {
    const list = normalizeDisplays([primary, projector], 10)
    expect(pickDefaultProjectionDisplay(list)?.id).toBe('20')
  })

  it('falls back to primary when only one display is connected', () => {
    const list = normalizeDisplays([primary], 10)
    expect(pickDefaultProjectionDisplay(list)?.id).toBe('10')
  })

  it('returns null when no displays exist', () => {
    expect(pickDefaultProjectionDisplay([])).toBeNull()
  })
})
