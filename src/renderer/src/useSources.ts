import { useCallback, useEffect, useRef, useState } from 'react'
import { appError, type AppError } from '@shared/errors'
import type { ShareSource } from '@shared/types'

export interface SourcesState {
  screens: ShareSource[]
  windows: ShareSource[]
  loading: boolean
  error: AppError | null
  refresh: () => void
}

const POLL_INTERVAL_MS = 4000

function mergeThumbnails(prev: ShareSource[], next: ShareSource[]): ShareSource[] {
  const thumbById = new Map<string, string>()
  for (const s of prev) {
    if (s.thumbnailUrl) thumbById.set(s.id, s.thumbnailUrl)
  }
  return next.map((s) => (s.thumbnailUrl ? s : { ...s, thumbnailUrl: thumbById.get(s.id) }))
}

/**
 * Discovers screens & windows. Runs a cheap 0x0 poll every 4s (paused while hovering the picker)
 * and fetches thumbnails on initial load, window focus, manual Refresh, or when a new source appears.
 */
export function useSources(paused = false): SourcesState {
  const [screens, setScreens] = useState<ShareSource[]>([])
  const [windows, setWindows] = useState<ShareSource[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<AppError | null>(null)
  const knownIdsRef = useRef<Set<string>>(new Set())

  const load = useCallback((includeThumbnails: boolean) => {
    const run = (withThumbs: boolean) => {
      window.screenflow
        .listSources({ includeThumbnails: withThumbs })
        .then((result) => {
          if (result.ok) {
            const nextIds = new Set([...result.screens, ...result.windows].map((s) => s.id))
            let hasNewSource = false
            for (const id of nextIds) {
              if (!knownIdsRef.current.has(id)) {
                hasNewSource = true
                break
              }
            }
            knownIdsRef.current = nextIds

            setScreens((prev) => (withThumbs ? result.screens : mergeThumbnails(prev, result.screens)))
            setWindows((prev) => (withThumbs ? result.windows : mergeThumbnails(prev, result.windows)))
            setError(null)

            // If cheap 0x0 poll discovered a newly opened window (e.g. GameMaker Runner), fetch its thumbnail once.
            if (!withThumbs && hasNewSource) {
              run(true)
            }
          } else {
            setError(appError(result.code, result.detail))
          }
        })
        .catch((err: unknown) => setError(appError('SOURCES_UNAVAILABLE', String(err))))
        .finally(() => setLoading(false))
    }
    run(includeThumbnails)
  }, [])

  const refresh = useCallback(() => {
    setLoading(true)
    load(true)
  }, [load])

  useEffect(() => {
    load(true)
  }, [load])

  useEffect(() => {
    const onFocus = () => {
      if (!paused) load(true)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load, paused])

  useEffect(() => {
    if (paused) return
    const timer = setInterval(() => load(false), POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [load, paused])

  return { screens, windows, loading, error, refresh }
}
