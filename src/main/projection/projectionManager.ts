import {
  BrowserWindow,
  globalShortcut,
  powerSaveBlocker,
  screen,
  type Display,
  type Rectangle
} from 'electron'
import {
  isValidDisplayId,
  type OpenProjectionResult,
  type ProjectionWindowState
} from '../../shared/ipc'

export const PROJECTION_FRAME_NAME = 'screenflow-projection'
export const EXIT_SHORTCUT = 'CommandOrControl+Shift+F12'
const EXIT_SHORTCUT_LABEL = 'Ctrl+Shift+F12'

/**
 * Manages the frameless borderless Projection BrowserWindow created via same-process
 * window.open() (No re-encode direct MediaStream). Handles mixed-DPI placement,
 * display-removed / metrics-changed recovery, global exit shortcut, and display sleep lock.
 */
export class ProjectionManager {
  private win: BrowserWindow | null = null
  private activeDisplayId: string | null = null
  private pendingDisplayId: string | null = null
  private closingReason: 'closed' | 'display-removed' | null = null
  private powerBlockerId: number | null = null
  private shortcutRegistered = false
  private readonly benchMode = process.env['SCREENFLOW_BENCH'] === '1'
  private readonly benchHeadless = process.env['SCREENFLOW_BENCH_HEADLESS'] === '1'

  constructor(private readonly onStateChange: (state: ProjectionWindowState) => void) {}

  getMediaSourceId(): string | null {
    return this.win && !this.win.isDestroyed() ? this.win.getMediaSourceId() : null
  }

  getBounds(): Rectangle | null {
    return this.win && !this.win.isDestroyed() ? this.win.getBounds() : null
  }

  getContentBounds(): Rectangle | null {
    return this.win && !this.win.isDestroyed() ? this.win.getContentBounds() : null
  }

  isOpen(): boolean {
    return !!this.win && !this.win.isDestroyed()
  }

  hasPendingOpen(): boolean {
    return this.pendingDisplayId !== null
  }

  getActiveDisplayId(): string | null {
    return this.activeDisplayId
  }

  /**
   * Authorizes opening a new projection window on `displayId`, or immediately moves
   * the already-open projection window to `displayId` without OS fullscreen animation.
   */
  prepareOpen(displayId: unknown): OpenProjectionResult {
    if (!isValidDisplayId(displayId)) return { ok: false, code: 'DISPLAY_NOT_FOUND' }
    const target = screen.getAllDisplays().find((d) => String(d.id) === displayId)
    if (!target) return { ok: false, code: 'DISPLAY_NOT_FOUND' }

    if (this.win && !this.win.isDestroyed()) {
      this.activeDisplayId = displayId
      this.placeBorderless(this.win, target)
      this.onStateChange({
        open: true,
        displayId,
        shortcutRegistered: this.shortcutRegistered,
        shortcutLabel: EXIT_SHORTCUT_LABEL
      })
      return { ok: true, displayId, alreadyOpen: true }
    }

    this.pendingDisplayId = displayId
    return { ok: true, displayId, alreadyOpen: false }
  }

  /** Attaches the child BrowserWindow created by Control Renderer's window.open(). */
  attachWindow(childWin: BrowserWindow): void {
    const displayId = this.pendingDisplayId
    this.pendingDisplayId = null

    const target =
      (displayId ? screen.getAllDisplays().find((d) => String(d.id) === displayId) : undefined) ??
      screen.getPrimaryDisplay()

    this.win = childWin
    this.activeDisplayId = String(target.id)
    this.closingReason = null

    childWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    childWin.webContents.on('will-navigate', (e) => e.preventDefault())

    this.placeBorderless(childWin, target)
    // Keep Control window focused on the primary display when opening on a secondary display.
    // In headless bench mode, keep opacity 0 so Chromium decodes video frames without appearing on the user's desktop.
    if (this.benchHeadless) {
      childWin.setOpacity(0)
      childWin.setIgnoreMouseEvents(true)
    }
    childWin.showInactive()

    this.startPowerBlocker()
    this.registerExitShortcut()

    childWin.on('closed', () => {
      this.stopPowerBlocker()
      this.unregisterExitShortcut()
      const reason = this.closingReason ?? 'closed'
      this.closingReason = null
      this.win = null
      this.activeDisplayId = null
      this.onStateChange({ open: false, reason })
    })

    this.onStateChange({
      open: true,
      displayId: this.activeDisplayId,
      shortcutRegistered: this.shortcutRegistered,
      shortcutLabel: EXIT_SHORTCUT_LABEL
    })
  }

  close(reason: 'closed' | 'display-removed' = 'closed'): void {
    this.pendingDisplayId = null
    if (!this.win || this.win.isDestroyed()) {
      this.stopPowerBlocker()
      this.unregisterExitShortcut()
      this.win = null
      this.activeDisplayId = null
      return
    }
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
      this.placeBorderless(this.win, display)
    }
  }

  /**
   * Places a frameless borderless window covering `display.bounds` above taskbar without
   * triggering Windows OS fullscreen enter/leave animations.
   * Requires resizable: true on Windows mixed-DPI; two setBounds calls place getContentBounds()
   * with 0px error across 125% <-> 300% displays (outer getBounds() includes 1-2px WS_THICKFRAME).
   */
  private placeBorderless(win: BrowserWindow, display: Display): void {
    win.setAlwaysOnTop(true, this.benchMode ? 'floating' : 'screen-saver')
    win.setBounds(display.bounds)
    win.setBounds(display.bounds)
  }

  private startPowerBlocker(): void {
    if (this.powerBlockerId === null) {
      this.powerBlockerId = powerSaveBlocker.start('prevent-display-sleep')
    }
  }

  private stopPowerBlocker(): void {
    if (this.powerBlockerId !== null) {
      if (powerSaveBlocker.isStarted(this.powerBlockerId)) {
        powerSaveBlocker.stop(this.powerBlockerId)
      }
      this.powerBlockerId = null
    }
  }

  private registerExitShortcut(): void {
    this.unregisterExitShortcut()
    try {
      this.shortcutRegistered = globalShortcut.register(EXIT_SHORTCUT, () => {
        this.close('closed')
      })
      if (!this.shortcutRegistered) {
        console.warn(`[ScreenFlow] Could not register global exit shortcut ${EXIT_SHORTCUT} (in use by another app)`)
      }
    } catch {
      this.shortcutRegistered = false
    }
  }

  private unregisterExitShortcut(): void {
    if (this.shortcutRegistered) {
      globalShortcut.unregister(EXIT_SHORTCUT)
      this.shortcutRegistered = false
    }
  }
}
