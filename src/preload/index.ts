import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC,
  isValidDisplayId,
  isValidSourceId,
  type ProjectionWindowState,
  type ScreenFlowApi
} from '../shared/ipc'
import type { DisplayInfo } from '../shared/types'

const api: ScreenFlowApi = {
  listSources: (options) => ipcRenderer.invoke(IPC.listSources, { includeThumbnails: options?.includeThumbnails !== false }),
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
  onGpuCrashed: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, reason: string) => cb(reason)
    ipcRenderer.on(IPC.gpuCrashed, listener)
    return () => ipcRenderer.removeListener(IPC.gpuCrashed, listener)
  }
}

contextBridge.exposeInMainWorld('screenflow', api)
