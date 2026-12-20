import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC,
  isValidDisplayId,
  isValidProjectionSignal,
  isValidSourceId,
  type ProjectionSignal,
  type ProjectionWindowState,
  type ScreenFlowApi
} from '../shared/ipc'
import type { DisplayInfo } from '../shared/types'

const api: ScreenFlowApi = {
  listSources: () => ipcRenderer.invoke(IPC.listSources),
  prepareCapture: async (sourceId) => {
    if (!isValidSourceId(sourceId)) return { ok: false, code: 'INVALID_SOURCE_ID' }
    return ipcRenderer.invoke(IPC.prepareCapture, sourceId)
  },
  clearPendingCapture: () => ipcRenderer.invoke(IPC.clearPendingCapture),
  listDisplays: () => ipcRenderer.invoke(IPC.listDisplays),
  onDisplaysChanged: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, displays: DisplayInfo[]) => cb(displays)
    ipcRenderer.on(IPC.displaysChanged, listener)
    return () => ipcRenderer.removeListener(IPC.displaysChanged, listener)
  },
  openProjection: async (displayId) => {
    if (!isValidDisplayId(displayId)) return { ok: false, code: 'DISPLAY_NOT_FOUND' }
    return ipcRenderer.invoke(IPC.openProjection, displayId)
  },
  closeProjection: () => ipcRenderer.invoke(IPC.closeProjection),
  onProjectionState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: ProjectionWindowState) => cb(state)
    ipcRenderer.on(IPC.projectionState, listener)
    return () => ipcRenderer.removeListener(IPC.projectionState, listener)
  },
  sendProjectionSignal: async (signal) => {
    if (!isValidProjectionSignal(signal)) return
    await ipcRenderer.invoke(IPC.projectionSignal, signal)
  },
  onProjectionSignal: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, signal: ProjectionSignal) => cb(signal)
    ipcRenderer.on(IPC.projectionSignal, listener)
    return () => ipcRenderer.removeListener(IPC.projectionSignal, listener)
  }
}

contextBridge.exposeInMainWorld('screenflow', api)
