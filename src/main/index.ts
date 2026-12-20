import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  screen,
  session,
  type IpcMainInvokeEvent,
  type WebContents,
  type WebFrameMain
} from 'electron'
import {
  IPC,
  type ListSourcesResult,
  type OpenProjectionResult,
  type PrepareCaptureResult
} from '../shared/ipc'
import type { DisplayInfo } from '../shared/types'
import { findSource, listShareSources, type GetSources } from './sources/sourceManager'
import { DisplayMediaGate } from './capture/displayMediaGate'
import { normalizeDisplays } from './projection/displayManager'
import { PROJECTION_FRAME_NAME, ProjectionManager } from './projection/projectionManager'
import { runBench } from './devBench'
import { runSmoke } from './devSmoke'

const SMOKE = process.argv.includes('--smoke') && !app.isPackaged
const BENCH_HEADLESS = process.argv.includes('--bench-headless') && !app.isPackaged
const BENCH_VISUAL = process.argv.includes('--bench-visual') && !app.isPackaged
const IS_BENCH = BENCH_HEADLESS || BENCH_VISUAL

const getSources: GetSources = (options) => desktopCapturer.getSources(options)
const gate = new DisplayMediaGate((id) => findSource(getSources, id))
let mainWindow: BrowserWindow | null = null
let projectionManager: ProjectionManager | null = null

function loadRendererPage(win: BrowserWindow, hash?: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
}

function isControlFrame(frame: WebFrameMain | null | undefined): boolean {
  const main = mainWindow?.webContents.mainFrame
  return !!frame && !!main && frame.processId === main.processId && frame.routingId === main.routingId
}

function isControlSender(event: IpcMainInvokeEvent): boolean {
  return event.sender === mainWindow?.webContents && isControlFrame(event.senderFrame)
}

function isControlContents(contents: WebContents | null): boolean {
  return !!contents && contents === mainWindow?.webContents
}

function currentDisplays(): DisplayInfo[] {
  return normalizeDisplays(screen.getAllDisplays(), screen.getPrimaryDisplay().id)
}

function broadcastDisplays(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(IPC.displaysChanged, currentDisplays())
  }
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'ScreenFlow',
    backgroundColor: '#111315',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.once('ready-to-show', () => {
    if (!BENCH_HEADLESS) win.show()
  })

  // Only allow opening the authorized same-process Projection window; deny all other popups.
  win.webContents.setWindowOpenHandler(({ frameName }) => {
    if (frameName === PROJECTION_FRAME_NAME && projectionManager?.hasPendingOpen()) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          frame: false,
          show: false,
          backgroundColor: '#000000',
          autoHideMenuBar: true,
          resizable: true,
          movable: true,
          fullscreenable: false,
          skipTaskbar: BENCH_HEADLESS,
          title: 'ScreenFlow Projection',
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            backgroundThrottling: !IS_BENCH
          }
        }
      }
    }
    return { action: 'deny' }
  })

  win.webContents.on('did-create-window', (childWin) => {
    projectionManager?.attachWindow(childWin)
  })

  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.on('closed', () => {
    gate.clear()
    projectionManager?.close('closed')
    mainWindow = null
  })

  loadRendererPage(win, SMOKE || IS_BENCH ? 'smoke' : undefined)
  return win
}

function registerIpc(): void {
  ipcMain.handle(IPC.listSources, async (event, rawOptions?: { includeThumbnails?: boolean }): Promise<ListSourcesResult> => {
    if (!isControlSender(event) || !mainWindow) return { ok: false, code: 'UNAUTHORIZED_SENDER' }
    try {
      const exclude = [mainWindow.getMediaSourceId()]
      const projId = projectionManager?.getMediaSourceId()
      if (projId) exclude.push(projId)
      const includeThumbnails = rawOptions?.includeThumbnails !== false
      return { ok: true, ...(await listShareSources(getSources, exclude, includeThumbnails)) }
    } catch (err) {
      return { ok: false, code: 'SOURCES_UNAVAILABLE', detail: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(IPC.prepareCapture, async (event, sourceId: unknown): Promise<PrepareCaptureResult> => {
    if (!isControlSender(event)) return { ok: false, code: 'UNAUTHORIZED_SENDER' }
    return gate.prepare(sourceId)
  })

  ipcMain.handle(IPC.clearPendingCapture, (event) => {
    if (isControlSender(event)) gate.clear()
  })

  ipcMain.handle(IPC.listDisplays, (event): DisplayInfo[] => {
    if (!isControlSender(event)) return []
    return currentDisplays()
  })

  ipcMain.handle(IPC.openProjection, (event, displayId: unknown): OpenProjectionResult => {
    if (!isControlSender(event) || !projectionManager) return { ok: false, code: 'UNAUTHORIZED_SENDER' }
    return projectionManager.prepareOpen(displayId)
  })

  ipcMain.handle(IPC.closeProjection, (event) => {
    if (isControlSender(event)) projectionManager?.close('closed')
  })
}

function registerSessionHandlers(): void {
  const ses = session.defaultSession

  // Only the control window may capture, and only the source it explicitly prepared.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!isControlFrame(request.frame) || !request.videoRequested) {
      callback(null)
      return
    }
    const source = await gate.consume()
    if (!source) {
      console.warn('[ScreenFlow] displayMedia request denied: no valid prepared source')
      callback(null)
      return
    }
    callback({ video: source })
  })

  // Screen capture only; camera/microphone ('media') and everything else is denied.
  const allowed = new Set(['display-capture'])
  ses.setPermissionRequestHandler((contents, permission, callback) => {
    callback(isControlContents(contents) && allowed.has(permission))
  })
  ses.setPermissionCheckHandler((contents, permission) => isControlContents(contents) && allowed.has(permission))
}

function registerDisplayListeners(): void {
  screen.on('display-added', () => broadcastDisplays())
  screen.on('display-removed', (_event, oldDisplay) => {
    projectionManager?.handleDisplayRemoved(oldDisplay)
    broadcastDisplays()
  })
  screen.on('display-metrics-changed', (_event, display) => {
    projectionManager?.handleDisplayMetricsChanged(display)
    broadcastDisplays()
  })
}

app.on('child-process-gone', (_event, details) => {
  if (details.type === 'GPU') {
    console.warn(`[ScreenFlow] GPU process gone: ${details.reason}`)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC.gpuCrashed, details.reason)
    }
  }
})

app.whenReady().then(() => {
  if (IS_BENCH) process.env['SCREENFLOW_BENCH'] = '1'
  if (BENCH_HEADLESS) process.env['SCREENFLOW_BENCH_HEADLESS'] = '1'

  void app
    .getGPUInfo('basic')
    .then((info) => console.info('[ScreenFlow] GPU info', info))
    .catch(() => undefined)

  projectionManager = new ProjectionManager((state) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC.projectionState, state)
    }
  })
  registerIpc()
  registerSessionHandlers()
  registerDisplayListeners()
  mainWindow = createMainWindow()
  if (SMOKE) void runSmoke(mainWindow, projectionManager)
  else if (BENCH_HEADLESS) void runBench(mainWindow, projectionManager, 'headless', () => gate.getLastTimings())
  else if (BENCH_VISUAL) void runBench(mainWindow, projectionManager, 'visual', () => gate.getLastTimings())
})

app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => projectionManager?.close('closed'))
