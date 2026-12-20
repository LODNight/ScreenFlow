import { app, BrowserWindow, screen } from 'electron'
import type { ProjectionManager } from './projection/projectionManager'

/**
 * Dev-only end-to-end check (`npm run smoke`). Drives the real renderer
 * SessionManager/CaptureEngine through the real IPC + display-media gate on
 * this Windows machine, prints JSON results and exits non-zero on failure.
 */
export async function runSmoke(control: BrowserWindow, projection: ProjectionManager): Promise<void> {
  const results: Array<{ name: string; ok: boolean; detail?: unknown }> = []
  const check = (name: string, ok: boolean, detail?: unknown) => results.push({ name, ok, detail })
  const js = <T>(code: string): Promise<T> => control.webContents.executeJavaScript(`(async () => { ${code} })()`)
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  try {
    await new Promise<void>((r) => (control.webContents.isLoading() ? control.webContents.once('did-finish-load', () => r()) : r()))
    await sleep(500)

    const target = new BrowserWindow({ width: 480, height: 320, title: 'ScreenFlow Smoke Target', show: true })
    await target.loadURL('data:text/html,<title>ScreenFlow Smoke Target</title><body style="background:%2300a86b"><h1>target</h1></body>')
    await sleep(1000)

    const list = await js<{ ok: boolean; screens: { id: string }[]; windows: { id: string; name: string }[] }>('return window.screenflow.listSources()')
    check('lists screens', list.ok && list.screens.length > 0, list.screens?.length)
    check('lists windows', list.ok && list.windows.length > 0, list.windows?.length)
    check('control window excluded', !list.windows.some((w) => w.id === control.getMediaSourceId()))
    const targetSource = list.windows.find((w) => w.name === 'ScreenFlow Smoke Target')
    check('target window listed', !!targetSource)

    const run = (expr: string) =>
      js<{ status: string; code?: string; live: number; settings?: unknown }>(`
        const { sessionManager: m, engine: e } = window.__sf;
        ${expr};
        const s = m.getSnapshot();
        return { status: s.status, code: s.error?.code, live: e.liveTrackCount(),
                 settings: m.getStream()?.getVideoTracks()[0]?.getSettings() };`)

    const screen1 = JSON.stringify({ ...list.screens[0], thumbnailUrl: undefined })
    const s1 = await run(`await m.start(${screen1})`)
    check('screen capture starts', s1.status === 'sharing' && s1.live === 1, s1)
    const s2 = await run('await m.stop()')
    check('stop releases tracks', s2.status === 'idle' && s2.live === 0, s2)

    const win = JSON.stringify({ ...targetSource, thumbnailUrl: undefined, appIconUrl: undefined })
    const w1 = await run(`await m.start(${win})`)
    check('window capture starts', w1.status === 'sharing' && w1.live === 1, w1)
    const sw = await run(`await m.start(${screen1})`)
    check('switch source keeps one live track', sw.status === 'sharing' && sw.live === 1, sw)
    await run(`await m.start(${win})`)

    target.close()
    await sleep(2500)
    const ended = await run('')
    check('closed window -> SOURCE_ENDED, no fallback', ended.status === 'error' && ended.code === 'SOURCE_ENDED' && ended.live === 0, ended)

    const gone = await run(`m.clearError(); await m.start(${win})`)
    check('vanished source cannot be started', gone.status === 'error' && gone.code === 'SOURCE_NOT_FOUND' && gone.live === 0, gone)

    const raw = await js<string>(`
      try { const s = await navigator.mediaDevices.getDisplayMedia({ video: true }); s.getTracks().forEach(t => t.stop()); return 'granted' }
      catch (e) { return e.name }`)
    check('getDisplayMedia without prepare is denied', raw !== 'granted', raw)

    const loop = await run(`m.clearError(); for (let i = 0; i < 20; i++) { await m.start(${screen1}); await m.stop(); }`)
    check('20x start/stop leaves no live tracks', loop.status === 'idle' && loop.live === 0, loop)

    // --- M2 Local Projection checks ---
    const displays = await js<Array<{ id: string; isPrimary: boolean; bounds: { x: number; y: number; width: number; height: number } }>>('return window.screenflow.listDisplays()')
    check('lists displays', displays.length > 0, displays.length)
    const projDisplay = displays.find((d) => !d.isPrimary) ?? displays[0]

    const pOn = await js<{ status: string; projStatus: string; live: number }>(`
      const { sessionManager: m, engine: e } = window.__sf;
      await m.start(${screen1});
      await m.setProjection(true, ${JSON.stringify(projDisplay?.id ?? null)});
      const s = m.getSnapshot();
      return { status: s.status, projStatus: s.projectionOutput.status, live: e.liveTrackCount() };`)
    check('projection connects via loopback WebRTC with 1 live track', pOn.status === 'sharing' && pOn.projStatus === 'active' && pOn.live === 1, pOn)

    await sleep(400)
    const bounds1 = projection.getBounds()
    const target1 = screen.getAllDisplays().find((d) => String(d.id) === projDisplay?.id)
    check(
      'projection bounds match initial target display',
      !!bounds1 && !!target1 && bounds1.x === target1.bounds.x && bounds1.y === target1.bounds.y,
      { actual: bounds1, expected: target1?.bounds }
    )

    if (displays.length >= 2) {
      const otherDisplay = displays.find((d) => d.id !== projDisplay?.id)!
      await js(`await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(otherDisplay.id)})`)
      await sleep(500)
      const bounds2 = projection.getBounds()
      const target2 = screen.getAllDisplays().find((d) => String(d.id) === otherDisplay.id)
      check(
        'moving projection lands on second target display',
        !!bounds2 && !!target2 && bounds2.x === target2.bounds.x && bounds2.y === target2.bounds.y,
        { actual: bounds2, expected: target2?.bounds }
      )
      await js(`await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(projDisplay!.id)})`)
      await sleep(500)
    }

    if (list.screens.length >= 2) {
      const screen2 = JSON.stringify({ ...list.screens[1], thumbnailUrl: undefined })
      const switched = await js<{ status: string; projStatus: string; live: number }>(`
        const { sessionManager: m, engine: e } = window.__sf;
        await m.start(${screen2});
        const s = m.getSnapshot();
        return { status: s.status, projStatus: s.projectionOutput.status, live: e.liveTrackCount() };`)
      check('switching screen source keeps projection active with 1 track', switched.status === 'sharing' && switched.projStatus === 'active' && switched.live === 1, switched)
    }

    const listDuringProj = await js<{ ok: boolean; windows: { name: string }[] }>('return window.screenflow.listSources()')
    check('projection window excluded from sources', listDuringProj.ok && !listDuringProj.windows.some((w) => w.name === 'ScreenFlow Projection'))

    const pOff = await js<{ status: string; projStatus: string; live: number }>(`
      const { sessionManager: m, engine: e } = window.__sf;
      await m.setProjection(false, ${JSON.stringify(projDisplay?.id ?? null)});
      const s = m.getSnapshot();
      return { status: s.status, projStatus: s.projectionOutput.status, live: e.liveTrackCount() };`)
    check('disabling projection keeps capture active', pOff.status === 'sharing' && pOff.projStatus === 'disabled' && pOff.live === 1, pOff)

    const pStop = await run('await m.stop()')
    check('final stop cleans up tracks', pStop.status === 'idle' && pStop.live === 0, pStop)
  } catch (err) {
    check('smoke harness', false, String(err))
  }

  const failed = results.filter((r) => !r.ok)
  console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 2))
  app.exit(failed.length ? 1 : 0)
}
