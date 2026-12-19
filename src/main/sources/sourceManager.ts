import type { DesktopCapturerSource, SourcesOptions } from 'electron'
import type { ShareSource } from '../../shared/types'

export type GetSources = (options: SourcesOptions) => Promise<DesktopCapturerSource[]>

const THUMBNAIL_SIZE = { width: 320, height: 180 }

export function normalizeSource(source: DesktopCapturerSource): ShareSource {
  const type = source.id.startsWith('screen:') ? 'screen' : 'window'
  const thumbnail = source.thumbnail?.isEmpty() ? undefined : source.thumbnail?.toDataURL()
  const icon = source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : undefined
  return {
    id: source.id,
    type,
    name: source.name,
    thumbnailUrl: thumbnail,
    appIconUrl: icon,
    displayId: type === 'screen' && source.display_id ? source.display_id : undefined
  }
}

/** Lists screens and windows separately, excluding ScreenFlow's own windows (by media source id). */
export async function listShareSources(
  getSources: GetSources,
  excludeIds: readonly string[]
): Promise<{ screens: ShareSource[]; windows: ShareSource[] }> {
  const sources = await getSources({
    types: ['screen', 'window'],
    thumbnailSize: THUMBNAIL_SIZE,
    fetchWindowIcons: true
  })
  const excluded = new Set(excludeIds)
  const normalized = sources
    .filter((s) => !excluded.has(s.id) && s.name.trim() !== '')
    .map(normalizeSource)
  return {
    screens: normalized.filter((s) => s.type === 'screen'),
    windows: normalized.filter((s) => s.type === 'window')
  }
}

/** Looks up one source by exact id. No thumbnails, so it is cheap enough to run per capture. */
export async function findSource(getSources: GetSources, id: string): Promise<DesktopCapturerSource | undefined> {
  const sources = await getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
  return sources.find((s) => s.id === id)
}
