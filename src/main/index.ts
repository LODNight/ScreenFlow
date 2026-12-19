import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  session,
  type IpcMainInvokeEvent,
  type WebContents,
  type WebFrameMain
} from 'electron'
import { IPC, type ListSourcesResult, type PrepareCaptureResult } from '../shared/ipc'
import { findSource, listShareSources, type GetSources } from './sources/sourceManager'
import { DisplayMediaGate } from './capture/displayMediaGate'
import { runSmoke } from './devSmoke'

const SMOKE = process.argv.includes('--smoke') && !app.isPackaged

const getSources: GetSources = (options) => desktopCapturer.getSources(options)
const gate = new DisplayMediaGate((id) => findSource(getSources, id))
let mainWindow: BrowserWindow | null = null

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

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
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

  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.on('closed', () => {
    gate.clear()
    mainWindow = null
  })

  const hash = SMOKE ? 'smoke' : undefined
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
  return win
}

function registerIpc(): void {
  ipcMain.handle(IPC.listSources, async (event): Promise<ListSourcesResult> => {
    if (!isControlSender(event) || !mainWindow) return { ok: false, code: 'UNAUTHORIZED_SENDER' }
    try {
      // Never offer the control window itself as a capture source.
      const exclude = [mainWindow.getMediaSourceId()]
      return { ok: true, ...(await listShareSources(getSources, exclude)) }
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
}

function registerSessionHandlers(): void {
  const ses = session.defaultSession

  // Only the control window may capture, and only the source it explicitly prepared.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    const source = isControlFrame(request.frame) && request.videoRequested ? await gate.consume() : null
    callback(source ? { video: source } : null)
  })

  // Screen capture only; camera/microphone ('media') and everything else is denied.
  const allowed = new Set(['display-capture'])
  ses.setPermissionRequestHandler((contents, permission, callback) => {
    callback(isControlContents(contents) && allowed.has(permission))
  })
  ses.setPermissionCheckHandler((contents, permission) => isControlContents(contents) && allowed.has(permission))
}

app.whenReady().then(() => {
  registerIpc()
  registerSessionHandlers()
  mainWindow = createMainWindow()
  if (SMOKE) void runSmoke(mainWindow)
})

app.on('window-all-closed', () => app.quit())
