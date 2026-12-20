import type { ProjectionBridgeApi, ScreenFlowApi } from '../shared/ipc'

declare global {
  interface Window {
    screenflow: ScreenFlowApi
    projectionBridge?: ProjectionBridgeApi
  }
}

export {}
