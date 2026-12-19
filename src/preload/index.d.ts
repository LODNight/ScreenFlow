import type { ScreenFlowApi } from '../shared/ipc'

declare global {
  interface Window {
    screenflow: ScreenFlowApi
  }
}

export {}
