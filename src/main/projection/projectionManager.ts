import { join } from 'node:path'
import { BrowserWindow, screen, type Display, type Rectangle, type WebContents } from 'electron'
import {
  IPC,
  isValidDisplayId,
  type OpenProjectionResult,
  type ProjectionSignal,
  type ProjectionWindowState
} from '../../shared/ipc'

/**
 * Owns the dedicated content-only Projection BrowserWindow on a chosen display.
 * Handles Windows mixed-DPI fullscreen placement, display removal, and metrics changes.
 */
export class ProjectionManager {
  private win: BrowserWindow | null = null
  private activeDisplayId: string | null = null
  private closingReason: 'closed' | 'display-removed' | null = null
  private pendingLeaveListener: (() => void) | null = null

  constructor(
    private readonly preloadPath: string,
    private readonly loadProjectionUrl: (win: BrowserWindow) => void,
    private readonly onStateChange: (state: ProjectionWindowState) => void
  ) {}

  getWebContents(): WebContents | null {
    return this.win && !this.win.isDestroyed() ? this.win.webContents : null
  }

  getMediaSourceId(): string | null {
    return this.win && !this.win.isDestroyed() ? this.win.getMediaSourceId() : null
  }

  getBounds(): Rectangle | null {
    return this.win && !this.win.isDestroyed() ? this.win.getBounds() : null
  }

  isOpen(): boolean {
    return !!this.win && !this.win.isDestroyed()
  }

  getActiveDisplayId(): string | null {
    return this.activeDisplayId
  }

  open(displayId: unknown): OpenProjectionResult {
    if (!isValidDisplayId(displayId)) return { ok: false, code: 'DISPLAY_NOT_FOUND' }
    const target = screen.getAllDisplays().find((d) => String(d.id) === displayId)
    if (!target) return { ok: false, code: 'DISPLAY_NOT_FOUND' }

    if (this.win && !this.win.isDestroyed()) {
      if (this.activeDisplayId === displayId && this.win.isFullScreen()) {
        return { ok: true, displayId }
      }
      this.activeDisplayId = displayId
      this.placeFullscreen(this.win, target)
      this.onStateChange({ open: true, displayId })
      return { ok: true, displayId }
    }

    // Keep resizable/movable true on frameless window so Windows allows cross-monitor setBounds across DPIs.
    const win = new BrowserWindow({
      x: target.bounds.x,
      y: target.bounds.y,
      width: target.bounds.width,
      height: target.bounds.height,
      frame: false,
      show: false,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      resizable: true,
      movable: true,
      fullscreenable: true,
      title: 'ScreenFlow Projection',
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    this.win = win
    this.activeDisplayId = displayId
    this.closingReason = null

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return
      this.placeFullscreen(win, target)
      // Keep the Control window focused on the primary display when projecting to a secondary display.
      win.showInactive()
    })

    win.on('closed', () => {
      this.clearPendingLeave(win)
      const reason = this.closingReason ?? 'closed'
      this.closingReason = null
      this.win = null
      this.activeDisplayId = null
      this.onStateChange({ open: false, reason })
    })

    this.loadProjectionUrl(win)
    this.onStateChange({ open: true, displayId })
    return { ok: true, displayId }
  }

  close(reason: 'closed' | 'display-removed' = 'closed'): void {
    if (!this.win || this.win.isDestroyed()) {
      this.win = null
      this.activeDisplayId = null
      return
    }
    this.clearPendingLeave(this.win)
    this.closingReason = reason
    this.win.close()
  }

  handleDisplayRemoved(removed: Display): void {
    if (this.activeDisplayId && String(removed.id) === this.activeDisplayId) {
      this.close('display-removed')
    }
  }

  handleDisplayMetricsChanged(display: Display): void {
    if (!this.win || this.win.isDestroyed()) return
    if (this.activeDisplayId && String(display.id) === this.activeDisplayId) {
      this.placeFullscreen(this.win, display)
    }
  }

  forwardSignalToProjection(signal: ProjectionSignal): void {
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send(IPC.projectionSignal, signal)
    }
  }

  private clearPendingLeave(win: BrowserWindow): void {
    if (this.pendingLeaveListener) {
      win.removeListener('leave-full-screen', this.pendingLeaveListener)
      this.pendingLeaveListener = null
    }
  }

  /**
   * Positions a BrowserWindow on `display` cleanly across mixed Windows DPI scales.
   * Waits for Windows to finish exiting fullscreen before moving to the new monitor.
   */
  private placeFullscreen(win: BrowserWindow, display: Display): void {
    this.clearPendingLeave(win)

    const applyBoundsAndFullscreen = () => {
      if (win.isDestroyed()) return
      // Setting bounds twice on Windows moves into the target display's DPI first, then applies exact DIP size.
      win.setBounds(display.bounds)
      win.setBounds(display.bounds)
      win.setFullScreen(true)
    }

    if (win.isFullScreen()) {
      const onLeave = () => {
        this.pendingLeaveListener = null
        applyBoundsAndFullscreen()
      }
      this.pendingLeaveListener = onLeave
      win.once('leave-full-screen', onLeave)
      win.setFullScreen(false)
    } else {
      applyBoundsAndFullscreen()
    }
  }
}

export function projectionPreloadPath(mainDir: string): string {
  return join(mainDir, '../preload/projection.js')
}
