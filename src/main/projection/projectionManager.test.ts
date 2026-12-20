import { describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => {
  const displays = [
    { id: 10, bounds: { x: 0, y: 0, width: 1536, height: 960 }, scaleFactor: 1.25 },
    { id: 20, bounds: { x: 1536, y: 0, width: 1280, height: 720 }, scaleFactor: 3 }
  ]
  const shortcutRegister = vi.fn(() => true)
  const shortcutUnregister = vi.fn()
  const powerStart = vi.fn(() => 42)
  const powerStop = vi.fn()
  const powerIsStarted = vi.fn(() => true)
  return { displays, shortcutRegister, shortcutUnregister, powerStart, powerStop, powerIsStarted }
})

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: {
    getAllDisplays: () => hoisted.displays,
    getPrimaryDisplay: () => hoisted.displays[0]
  },
  globalShortcut: {
    register: hoisted.shortcutRegister,
    unregister: hoisted.shortcutUnregister
  },
  powerSaveBlocker: {
    start: hoisted.powerStart,
    stop: hoisted.powerStop,
    isStarted: hoisted.powerIsStarted
  }
}))

import type { BrowserWindow, Display } from 'electron'
import { EXIT_SHORTCUT, ProjectionManager } from './projectionManager'

function makeFakeWindow() {
  let destroyed = false
  let bounds = { x: 0, y: 0, width: 0, height: 0 }
  const handlers: Record<string, Array<() => void>> = {}
  const setBounds = vi.fn((b: typeof bounds) => {
    bounds = { ...b }
  })
  const setAlwaysOnTop = vi.fn()
  const showInactive = vi.fn()
  const close = vi.fn(() => {
    if (destroyed) return
    destroyed = true
    for (const cb of handlers['closed'] ?? []) cb()
  })
  const win = {
    isDestroyed: () => destroyed,
    getBounds: () => bounds,
    getContentBounds: () => bounds,
    getMediaSourceId: () => 'window:777:0',
    setBounds,
    setAlwaysOnTop,
    showInactive,
    close,
    on: (ev: string, cb: () => void) => {
      ;(handlers[ev] ??= []).push(cb)
    },
    webContents: {
      setWindowOpenHandler: vi.fn(),
      on: vi.fn()
    }
  } as unknown as BrowserWindow
  return { win, setBounds, setAlwaysOnTop, showInactive, close }
}

describe('ProjectionManager (mocked multi-monitor 125% & 300%)', () => {
  it('places borderless window on 300% secondary display, moves to 125% primary with exact bounds, and cleans up on display-removed', () => {
    hoisted.shortcutRegister.mockClear()
    hoisted.shortcutUnregister.mockClear()
    hoisted.powerStart.mockClear()
    hoisted.powerStop.mockClear()

    const states: Array<{ open: boolean; displayId?: string; reason?: string }> = []
    const mgr = new ProjectionManager((s) => states.push(s))

    expect(mgr.prepareOpen('20')).toEqual({ ok: true, displayId: '20', alreadyOpen: false })
    const fake = makeFakeWindow()
    mgr.attachWindow(fake.win)

    expect(fake.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
    // Two setBounds calls for Windows mixed-DPI accuracy
    expect(fake.setBounds).toHaveBeenCalledTimes(2)
    expect(fake.win.getContentBounds()).toEqual({ x: 1536, y: 0, width: 1280, height: 720 })
    expect(fake.showInactive).toHaveBeenCalledTimes(1)
    expect(hoisted.powerStart).toHaveBeenCalledWith('prevent-display-sleep')
    expect(hoisted.shortcutRegister).toHaveBeenCalledWith(EXIT_SHORTCUT, expect.any(Function))

    // Move to primary 125% display without re-opening
    expect(mgr.prepareOpen('10')).toEqual({ ok: true, displayId: '10', alreadyOpen: true })
    expect(fake.win.getContentBounds()).toEqual({ x: 0, y: 0, width: 1536, height: 960 })

    // Move back to 300% display, then simulate display disconnect
    expect(mgr.prepareOpen('20')).toEqual({ ok: true, displayId: '20', alreadyOpen: true })
    expect(fake.win.getContentBounds()).toEqual({ x: 1536, y: 0, width: 1280, height: 720 })
    mgr.handleDisplayRemoved(hoisted.displays[1] as unknown as Display)

    expect(fake.close).toHaveBeenCalledTimes(1)
    expect(hoisted.powerStop).toHaveBeenCalledWith(42)
    expect(hoisted.shortcutUnregister).toHaveBeenCalledWith(EXIT_SHORTCUT)
    expect(states[states.length - 1]).toEqual({ open: false, reason: 'display-removed' })
    expect(mgr.isOpen()).toBe(false)
  })
})
