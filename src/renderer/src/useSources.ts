import { useCallback, useEffect, useState } from 'react'
import { appError, type AppError } from '@shared/errors'
import type { ShareSource } from '@shared/types'

export interface SourcesState {
  screens: ShareSource[]
  windows: ShareSource[]
  loading: boolean
  error: AppError | null
  refresh: () => void
}

export function useSources(): SourcesState {
  const [screens, setScreens] = useState<ShareSource[]>([])
  const [windows, setWindows] = useState<ShareSource[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<AppError | null>(null)

  const load = useCallback(() => {
    window.screenflow
      .listSources()
      .then((result) => {
        if (result.ok) {
          setScreens(result.screens)
          setWindows(result.windows)
          setError(null)
        } else {
          setError(appError(result.code, result.detail))
        }
      })
      .catch((err: unknown) => setError(appError('SOURCES_UNAVAILABLE', String(err))))
      .finally(() => setLoading(false))
  }, [])

  const refresh = useCallback(() => {
    setLoading(true)
    load()
  }, [load])

  useEffect(() => {
    load()
  }, [load])

  return { screens, windows, loading, error, refresh }
}
