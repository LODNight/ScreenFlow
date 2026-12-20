import { describe, expect, it } from 'vitest'
import { CaptureError } from '@shared/errors'
import type { ShareSource } from '@shared/types'
import { CaptureEngine } from '../capture/captureEngine'
import { makeBridge, makeDisplayMedia } from '../capture/testFakes'
import type { ProjectionClosedEvent, ProjectionOutputPort } from '../projection/directProjectionOutput'
import { SessionManager } from './sessionManager'

const chrome: ShareSource = { id: 'window:1:0', type: 'window', name: 'Docs - Google Chrome' }
const notepad: ShareSource = { id: 'window:2:0', type: 'window', name: 'notes.txt - Notepad' }

function makeFakeProjection() {
  const calls = {
    start: [] as string[],
    move: [] as string[],
    updateStream: 0,
    stop: 0,
    dispose: 0
  }
  let failStart: Error | null = null
  const closeListeners = new Set<(e: ProjectionClosedEvent) => void>()

  const port: ProjectionOutputPort = {
    start: async (displayId) => {
      calls.start.push(displayId)
      if (failStart) throw failStart
    },
    moveDisplay: async (displayId) => {
      calls.move.push(displayId)
    },
    updateStream: async () => {
      calls.updateStream++
    },
    stop: async () => {
      calls.stop++
    },
    onExternalClose: (cb) => {
      closeListeners.add(cb)
      return () => closeListeners.delete(cb)
    },
    dispose: () => {
      calls.dispose++
    }
  }

  return {
    port,
    calls,
    setFailStart: (e: Error | null) => (failStart = e),
    emitExternalClose: (reason: 'closed' | 'display-removed') => {
      for (const cb of closeListeners) cb({ reason })
    }
  }
}

function setup(prepare = { ok: true } as const, withProjection = false) {
  const { bridge, calls } = makeBridge(prepare)
  const media = makeDisplayMedia()
  const engine = new CaptureEngine(bridge, media.fn)
  const projection = withProjection ? makeFakeProjection() : undefined
  const manager = new SessionManager(engine, undefined, () => 1000, projection?.port)
  const statuses: string[] = []
  manager.subscribe(() => statuses.push(manager.getSnapshot().status))
  return { manager, engine, media, calls, statuses, projection }
}

describe('SessionManager', () => {
  it('starts idle with no session', () => {
    const { manager } = setup()
    expect(manager.getSnapshot()).toMatchObject({ status: 'idle', session: null, error: null })
  })

  it('idle -> starting -> sharing, with outputs disabled by default', async () => {
    const { manager, statuses } = setup()
    await manager.start(chrome)
    const snap = manager.getSnapshot()
    expect(statuses).toEqual(['starting', 'sharing'])
    expect(snap.session?.source).toEqual(chrome)
    expect(snap.session?.startedAt).toBe(1000)
    expect(snap.session?.outputs.projection.enabled).toBe(false)
    expect(snap.session?.outputs.network.enabled).toBe(false)
    expect(manager.getStream()).not.toBeNull()
  })

  it('stop: sharing -> stopping -> idle, all tracks ended', async () => {
    const { manager, media, statuses } = setup()
    await manager.start(chrome)
    await manager.stop()
    expect(statuses.slice(-2)).toEqual(['stopping', 'idle'])
    expect(media.created[0]!.tracks[0]!.readyState).toBe('ended')
    expect(manager.getStream()).toBeNull()
  })

  it('switching source stops the old capture before starting the new one', async () => {
    const { manager, media, calls } = setup()
    await manager.start(chrome)
    await manager.start(notepad)
    expect(calls.prepare).toEqual([chrome.id, notepad.id])
    expect(media.created[0]!.tracks[0]!.readyState).toBe('ended')
    expect(media.created[1]!.tracks[0]!.readyState).toBe('live')
    expect(manager.getSnapshot().session?.source.id).toBe(notepad.id)
  })

  it('starting the same source twice does not create a duplicate capture', async () => {
    const { manager, media } = setup()
    await Promise.all([manager.start(chrome), manager.start(chrome)])
    expect(media.created).toHaveLength(1)
  })

  it('source ending reports SOURCE_ENDED and does not fall back to another source', async () => {
    const { manager, media, calls } = setup()
    await manager.start(chrome)
    media.created[0]!.tracks[0]!.endFromSource()
    const snap = manager.getSnapshot()
    expect(snap.status).toBe('error')
    expect(snap.error?.code).toBe('SOURCE_ENDED')
    expect(snap.session).toBeNull()
    expect(calls.prepare).toEqual([chrome.id])
  })

  it('prepare failure lands in error state with actionable message', async () => {
    const { manager } = setup({ ok: false, code: 'SOURCE_NOT_FOUND' } as never)
    await manager.start(chrome)
    expect(manager.getSnapshot().status).toBe('error')
    expect(manager.getSnapshot().error?.message).toMatch(/Refresh/)
  })

  it('stop during starting cancels and returns to idle without a live stream', async () => {
    const { manager, media } = setup()
    media.defer()
    const starting = manager.start(chrome)
    await Promise.resolve()
    await Promise.resolve()
    const stopping = manager.stop()
    media.release()
    await Promise.all([starting, stopping])
    expect(manager.getSnapshot().status).toBe('idle')
    expect(media.created.every((s) => s.tracks.every((t) => t.readyState === 'ended'))).toBe(true)
  })

  it('error can be cleared back to idle, and a new share can start', async () => {
    const { manager, media } = setup()
    await manager.start(chrome)
    media.created[0]!.tracks[0]!.endFromSource()
    manager.clearError()
    expect(manager.getSnapshot().status).toBe('idle')
    await manager.start(notepad)
    expect(manager.getSnapshot().status).toBe('sharing')
  })

  it('dispose() stops capture synchronously', async () => {
    const { manager, media } = setup()
    await manager.start(chrome)
    manager.dispose()
    expect(media.created[0]!.tracks[0]!.readyState).toBe('ended')
    expect(manager.getSnapshot().status).toBe('idle')
  })

  // --- M2 Local Projection tests ---

  it('toggling projection on/off during active sharing does not restart capture', async () => {
    const { manager, media, projection } = setup({ ok: true }, true)
    await manager.start(chrome)
    await manager.setProjection(true, '20')
    expect(projection!.calls.start).toEqual(['20'])
    expect(manager.getSnapshot().projectionOutput.status).toBe('active')
    expect(media.created).toHaveLength(1)

    await manager.setProjection(false, '20')
    expect(projection!.calls.stop).toBe(1)
    expect(manager.getSnapshot().projectionOutput.status).toBe('disabled')
    expect(manager.getSnapshot().status).toBe('sharing')
    expect(media.created).toHaveLength(1)
  })

  it('pre-enabling projection before start activates projection once capture starts', async () => {
    const { manager, projection } = setup({ ok: true }, true)
    await manager.setProjection(true, '20')
    expect(projection!.calls.start).toEqual([])
    await manager.start(chrome)
    expect(projection!.calls.start).toEqual(['20'])
    expect(manager.getSnapshot().projectionOutput.status).toBe('active')
  })

  it('switching source while projecting updates stream without restarting projection window', async () => {
    const { manager, projection } = setup({ ok: true }, true)
    await manager.setProjection(true, '20')
    await manager.start(chrome)
    await manager.start(notepad)
    expect(projection!.calls.start).toEqual(['20'])
    expect(projection!.calls.updateStream).toBe(1)
    expect(manager.getSnapshot().projectionOutput.status).toBe('active')
  })

  it('changing target display while active moves display without restarting capture', async () => {
    const { manager, media, projection } = setup({ ok: true }, true)
    await manager.setProjection(true, '20')
    await manager.start(chrome)
    await manager.setProjection(true, '10')
    expect(projection!.calls.move).toEqual(['10'])
    expect(media.created).toHaveLength(1)
  })

  it('display disconnect disables projection with error but keeps capture running', async () => {
    const { manager, media, projection } = setup({ ok: true }, true)
    await manager.setProjection(true, '20')
    await manager.start(chrome)
    projection!.emitExternalClose('display-removed')
    const snap = manager.getSnapshot()
    expect(snap.status).toBe('sharing')
    expect(snap.projectionEnabled).toBe(false)
    expect(snap.projectionOutput.status).toBe('error')
    expect(snap.projectionOutput.errorMessage).toMatch(/disconnected/i)
    expect(media.created[0]!.tracks[0]!.readyState).toBe('live')
  })

  it('projection start failure reports output error without stopping capture', async () => {
    const { manager, projection } = setup({ ok: true }, true)
    projection!.setFailStart(new CaptureError('DISPLAY_NOT_FOUND'))
    await manager.setProjection(true, '99')
    await manager.start(chrome)
    const snap = manager.getSnapshot()
    expect(snap.status).toBe('sharing')
    expect(snap.projectionOutput.status).toBe('error')
    expect(snap.projectionOutput.errorMessage).toMatch(/display/i)
  })

  it('latest-wins A -> B -> C stops B late-arriving tracks and shares C cleanly', async () => {
    const vscode: ShareSource = { id: 'window:3:0', type: 'window', name: 'App.tsx - VS Code' }
    const { manager, engine, media } = setup({ ok: true }, true)

    await manager.start(chrome) // A is live
    expect(media.created).toHaveLength(1)

    // Defer B's getDisplayMedia so C arrives while B is still in flight
    media.defer(true)
    const pB = manager.start(notepad)
    await Promise.resolve()
    await Promise.resolve()

    const pC = manager.start(vscode)
    // Allow C to resolve immediately while B resolves late
    media.defer(false)
    media.release()
    await Promise.all([pB, pC])

    const snap = manager.getSnapshot()
    expect(snap.status).toBe('sharing')
    expect(snap.session?.source.id).toBe(vscode.id)
    expect(engine.liveTrackCount()).toBe(1)
    // A and B's tracks must all be ended; only C's track stays live.
    const liveStreams = media.created.filter((s) => s.tracks.some((t) => t.readyState === 'live'))
    expect(liveStreams).toHaveLength(1)
  })

  it('latest-wins A -> B -> C ignores B rejection (permission/missing) so C starts cleanly without error state', async () => {
    const vscode: ShareSource = { id: 'window:3:0', type: 'window', name: 'App.tsx - VS Code' }
    const { manager, engine, media } = setup({ ok: true }, true)

    await manager.start(chrome) // A is live
    media.defer(true)
    const pB = manager.start(notepad)
    await Promise.resolve()
    await Promise.resolve()

    const pC = manager.start(vscode)
    // Reject B while C is queued to run next (C succeeds)
    media.defer(false)
    media.rejectPending(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    await Promise.all([pB, pC])

    const snap = manager.getSnapshot()
    expect(snap.status).toBe('sharing')
    expect(snap.error).toBeNull()
    expect(snap.session?.source.id).toBe(vscode.id)
    expect(engine.liveTrackCount()).toBe(1)
  })

  it('retrying the same source after a failure surfaces real errors and does not swallow them', async () => {
    const { manager, media } = setup({ ok: true }, true)
    media.fail(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    await manager.start(chrome)
    expect(manager.getSnapshot().status).toBe('error')
    expect(manager.getSnapshot().error?.code).toBe('PERMISSION_DENIED')

    // User clicks the exact same source again; error must still surface (not swallowed by desiredSource check).
    await manager.start(chrome)
    expect(manager.getSnapshot().status).toBe('error')
    expect(manager.getSnapshot().error?.code).toBe('PERMISSION_DENIED')
  })

  it('handleGpuCrash stops capture and preserves lastSource for one-click restore', async () => {
    const { manager, media } = setup({ ok: true }, true)
    await manager.start(chrome)
    manager.handleGpuCrash('crashed')
    const snap = manager.getSnapshot()
    expect(snap.status).toBe('error')
    expect(snap.lastSource?.id).toBe(chrome.id)
    expect(snap.error?.message).toMatch(/GPU process/i)
    expect(media.created[0]!.tracks[0]!.readyState).toBe('ended')
  })
})
