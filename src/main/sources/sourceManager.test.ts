import { describe, expect, it, vi } from 'vitest'
import type { DesktopCapturerSource } from 'electron'
import { findSource, listShareSources, type GetSources } from './sourceManager'

function fakeSource(id: string, name: string, thumb?: string): DesktopCapturerSource {
  return {
    id,
    name,
    display_id: id.startsWith('screen:') ? '100' : '',
    thumbnail: {
      isEmpty: () => !thumb,
      toDataURL: () => thumb ?? ''
    },
    appIcon: {
      isEmpty: () => true,
      toDataURL: () => ''
    }
  } as unknown as DesktopCapturerSource
}

const dropGameMakerOnThumb: GetSources = async (opts) => {
  if (opts.thumbnailSize?.width === 0) {
    return [
      fakeSource('screen:0:0', 'Screen 1'),
      fakeSource('window:3802942:0', 'aaaaa - GameMaker'),
      fakeSource('window:100:0', 'Chrome')
    ]
  }
  return [
    fakeSource('screen:0:0', 'Screen 1', 'data:image/png;base64,SCREEN'),
    fakeSource('window:100:0', 'Chrome', 'data:image/png;base64,CHROME')
  ]
}

const suffixChangedSelf: GetSources = async () => [
  fakeSource('window:555:2', 'ScreenFlow'),
  fakeSource('window:999:0', 'Target App')
]

const suffixChangedGameMaker: GetSources = async () => [
  fakeSource('window:3802942:2', 'aaaaa - GameMaker'),
  fakeSource('window:9999:0', 'Other')
]

const bothOwnWindowsPresent: GetSources = async () => [
  fakeSource('window:555:0', 'ScreenFlow'),
  fakeSource('window:777:0', 'ScreenFlow Projection'),
  fakeSource('window:999:0', 'Target App')
]

describe('sourceManager', () => {
  it('excludes both control and projection windows from listSources', async () => {
    const res = await listShareSources(bothOwnWindowsPresent, ['window:555:0', 'window:777:0'], false)
    expect(res.windows.map((w) => w.id)).toEqual(['window:999:0'])
  })

  it('keeps GPU/OpenGL windows (e.g. GameMaker) even when thumbnail enumeration drops them', async () => {
    const res = await listShareSources(dropGameMakerOnThumb, [], true)
    expect(res.screens).toHaveLength(1)
    expect(res.screens[0]!.thumbnailUrl).toBe('data:image/png;base64,SCREEN')
    expect(res.windows.map((w) => w.name)).toEqual(['aaaaa - GameMaker', 'Chrome'])
    expect(res.windows[0]!.thumbnailUrl).toBeUndefined()
    expect(res.windows[1]!.thumbnailUrl).toBe('data:image/png;base64,CHROME')
  })

  it('skips thumbnail pass when includeThumbnails is false (cheap periodic refresh)', async () => {
    const spy = vi.fn<GetSources>(async () => [fakeSource('window:3802942:0', 'aaaaa - GameMaker')])
    const res = await listShareSources(spy, [], false)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(res.windows).toHaveLength(1)
  })

  it('excludes own windows even if the trailing suffix changes', async () => {
    const res = await listShareSources(suffixChangedSelf, ['window:555:0'], false)
    expect(res.windows.map((w) => w.id)).toEqual(['window:999:0'])
  })

  it('findSource matches by stable HWND prefix if suffix changes, but never falls back to another window', async () => {
    expect((await findSource(suffixChangedGameMaker, 'window:3802942:0'))?.id).toBe('window:3802942:2')
    expect(await findSource(suffixChangedGameMaker, 'window:1111:0')).toBeUndefined()
  })
})
