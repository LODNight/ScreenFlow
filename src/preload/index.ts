import { contextBridge, ipcRenderer } from 'electron'
import { IPC, isValidSourceId, type ScreenFlowApi } from '../shared/ipc'

const api: ScreenFlowApi = {
  listSources: () => ipcRenderer.invoke(IPC.listSources),
  prepareCapture: async (sourceId) => {
    if (!isValidSourceId(sourceId)) return { ok: false, code: 'INVALID_SOURCE_ID' }
    return ipcRenderer.invoke(IPC.prepareCapture, sourceId)
  },
  clearPendingCapture: () => ipcRenderer.invoke(IPC.clearPendingCapture)
}

contextBridge.exposeInMainWorld('screenflow', api)
