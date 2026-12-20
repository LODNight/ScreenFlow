import type { DesktopCapturerSource, SourcesOptions } from 'electron'
import type { ShareSource } from '../../shared/types'

export type GetSources = (options: SourcesOptions) => Promise<DesktopCapturerSource[]>

const THUMBNAIL_SIZE = { width: 320, height: 180 }

/** Extracts the stable "window:<HWND>:" prefix for window sources, or null for screens. */
export function windowHandlePrefix(id: string): string | null {
  const match = /^window:([\w-]+):/.exec(id)
  return match ? `window:${match[1]}:` : null
}

function sourceKey(id: string): string {
  return windowHandlePrefix(id) ?? id
}

export function normalizeSource(source: DesktopCapturerSource, thumbnailUrl?: string): ShareSource {
  const type = source.id.startsWith('screen:') ? 'screen' : 'window'
  const ownThumb = source.thumbnail && !source.thumbnail.isEmpty() ? source.thumbnail.toDataURL() : undefined
  const icon = source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : undefined
  return {
    id: source.id,
    type,
    name: source.name,
    thumbnailUrl: thumbnailUrl ?? ownThumb,
    appIconUrl: icon,
    displayId: type === 'screen' && source.display_id ? source.display_id : undefined
  }
}

/**
 * Two-layer source discovery:
 * 1. Authoritative 0x0 enumeration so GPU/OpenGL windows (e.g. GameMaker) are never dropped when thumbnail capture fails.
 * 2. Optional best-effort thumbnail pass merged by exact id or HWND prefix.
 */
export async function listShareSources(
  getSources: GetSources,
  excludeIds: readonly string[],
  includeThumbnails = true
): Promise<{ screens: ShareSource[]; windows: ShareSource[] }> {
  const baseSources = await getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 0, height: 0 },
    fetchWindowIcons: true
  })

  const thumbMap = new Map<string, string>()
  if (includeThumbnails) {
    try {
      const withThumbs = await getSources({
        types: ['screen', 'window'],
        thumbnailSize: THUMBNAIL_SIZE,
        fetchWindowIcons: false
      })
      for (const s of withThumbs) {
        if (s.thumbnail && !s.thumbnail.isEmpty()) {
          const url = s.thumbnail.toDataURL()
          thumbMap.set(s.id, url)
          thumbMap.set(sourceKey(s.id), url)
        }
      }
    } catch {
      // Keep the authoritative 0x0 list even if thumbnail capture fails.
    }
  }

  const excludedKeys = new Set(excludeIds.map(sourceKey))
  const normalized = baseSources
    .filter((s) => !excludedKeys.has(sourceKey(s.id)) && s.name.trim() !== '')
    .map((s) => normalizeSource(s, thumbMap.get(s.id) ?? thumbMap.get(sourceKey(s.id))))

  return {
    screens: normalized.filter((s) => s.type === 'screen'),
    windows: normalized.filter((s) => s.type === 'window')
  }
}

/**
 * Looks up one source by exact id, or by stable HWND prefix if only the trailing suffix changed.
 * Never falls back to a different window or screen.
 */
export async function findSource(getSources: GetSources, id: string): Promise<DesktopCapturerSource | undefined> {
  const sources = await getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
  const exact = sources.find((s) => s.id === id)
  if (exact) return exact
  const prefix = windowHandlePrefix(id)
  if (!prefix) return undefined
  return sources.find((s) => s.id.startsWith(prefix))
}
