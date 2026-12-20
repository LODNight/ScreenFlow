import { contextBridge, ipcRenderer } from 'electron'
import type { ProjectionBridgeApi, ProjectionSignal } from '../shared/ipc'

// Keep runtime imports out of this preload so Electron's sandboxed preload stays a single self-contained file.
const SIGNAL_CHANNEL = 'projection:signal'
const CLOSE_CHANNEL = 'projection:close'

function isValidSignal(value: unknown): value is ProjectionSignal {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (v.type === 'ready') return true
  if ((v.type === 'offer' || v.type === 'answer') && typeof v.sdp === 'string') return true
  if (v.type === 'ice' && v.candidate && typeof v.candidate === 'object') return true
  return false
}

const bridge: ProjectionBridgeApi = {
  sendSignal: async (signal) => {
    if (!isValidSignal(signal)) return
    await ipcRenderer.invoke(SIGNAL_CHANNEL, signal)
  },
  onSignal: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, signal: ProjectionSignal) => cb(signal)
    ipcRenderer.on(SIGNAL_CHANNEL, listener)
    return () => ipcRenderer.removeListener(SIGNAL_CHANNEL, listener)
  },
  requestClose: () => ipcRenderer.invoke(CLOSE_CHANNEL)
}

contextBridge.exposeInMainWorld('projectionBridge', bridge)
