import { describe, expect, it } from 'vitest'
import { CaptureError } from '@shared/errors'
import { CaptureEngine } from './captureEngine'
import { makeBridge, makeDisplayMedia } from './testFakes'

const SRC = 'window:1234:0'

function setup(prepare = { ok: true } as const) {
  const { bridge, calls } = makeBridge(prepare)
  const media = makeDisplayMedia()
  const engine = new CaptureEngine(bridge, media.fn)
  return { engine, calls, media }
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p
    return 'resolved'
  } catch (e) {
    return (e as CaptureError).code
  }
}

describe('CaptureEngine', () => {
  it('prepares the exact source, then captures without audio', async () => {
    const { engine, calls, media } = setup()
    await engine.start(SRC)
    expect(calls.prepare).toEqual([SRC])
    expect(media.created).toHaveLength(1)
    expect(engine.liveTrackCount()).toBe(1)
  })

  it('stop() stops every track and releases the stream', async () => {
    const { engine, media } = setup()
    await engine.start(SRC)
    engine.stop()
    expect(media.created[0]!.tracks.every((t) => t.readyState === 'ended')).toBe(true)
    expect(engine.getStream()).toBeNull()
    expect(engine.liveTrackCount()).toBe(0)
    engine.stop() // idempotent
  })

  it('refuses a second capture while one is active', async () => {
    const { engine, media } = setup()
    await engine.start(SRC)
    expect(await codeOf(engine.start(SRC))).toBe('ALREADY_CAPTURING')
    expect(media.created).toHaveLength(1)
  })

  it('surfaces prepare failures without calling getDisplayMedia', async () => {
    const { engine, media } = setup({ ok: false, code: 'SOURCE_NOT_FOUND' } as never)
    expect(await codeOf(engine.start(SRC))).toBe('SOURCE_NOT_FOUND')
    expect(media.created).toHaveLength(0)
  })

  it('maps getDisplayMedia errors and clears the pending selection', async () => {
    const { engine, calls, media } = setup()
    media.fail(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    expect(await codeOf(engine.start(SRC))).toBe('PERMISSION_DENIED')
    expect(calls.clear).toBe(1)
  })

  it('discards a stream that arrives after stop() was called', async () => {
    const { engine, media } = setup()
    media.defer()
    const starting = engine.start(SRC)
    await Promise.resolve()
    await Promise.resolve()
    engine.stop()
    media.release()
    expect(await codeOf(starting)).toBe('CANCELLED')
    expect(media.created[0]!.tracks[0]!.readyState).toBe('ended')
    expect(engine.getStream()).toBeNull()
  })

  it('notifies onEnded when the source ends on its own, and cleans up', async () => {
    const { engine, media } = setup()
    let ended = 0
    engine.onEnded(() => ended++)
    await engine.start(SRC)
    media.created[0]!.tracks[0]!.endFromSource()
    expect(ended).toBe(1)
    expect(engine.getStream()).toBeNull()
  })

  it('does not report onEnded for a user stop', async () => {
    const { engine, media } = setup()
    let ended = 0
    engine.onEnded(() => ended++)
    await engine.start(SRC)
    engine.stop()
    media.created[0]!.tracks[0]!.endFromSource()
    expect(ended).toBe(0)
  })

  it('repeated start/stop leaves no live tracks behind', async () => {
    const { engine, media } = setup()
    for (let i = 0; i < 50; i++) {
      await engine.start(SRC)
      engine.stop()
    }
    expect(media.created).toHaveLength(50)
    expect(media.created.every((s) => s.tracks.every((t) => t.readyState === 'ended'))).toBe(true)
    expect(engine.liveTrackCount()).toBe(0)
  })
})
