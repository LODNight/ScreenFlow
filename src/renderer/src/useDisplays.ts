import { useEffect, useState } from 'react'
import type { DisplayInfo } from '@shared/types'

export function useDisplays(): DisplayInfo[] {
  const [displays, setDisplays] = useState<DisplayInfo[]>([])

  useEffect(() => {
    let active = true
    void window.screenflow.listDisplays().then((list) => {
      if (active) setDisplays(list)
    })
    const unsub = window.screenflow.onDisplaysChanged((list) => setDisplays(list))
    return () => {
      active = false
      unsub()
    }
  }, [])

  return displays
}
