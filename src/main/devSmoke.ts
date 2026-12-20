import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { IPC } from '../shared/ipc'
import type { ProjectionManager } from './projection/projectionManager'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Dev-only end-to-end check (`npm run smoke`). Drives the real renderer
 * SessionManager/CaptureEngine/DirectProjectionOutput through real IPC on
 * this Windows machine, prints JSON results and exits non-zero on failure.
 */
export async function runSmoke(control: BrowserWindow, projection: ProjectionManager): Promise<void> {
  const results: Array<{ name: string; ok: boolean; detail?: unknown }> = []
  const check = (name: string, ok: boolean, detail?: unknown) => results.push({ name, ok, detail })
  const js = <T>(code: string): Promise<T> => control.webContents.executeJavaScript(`(async () => { ${code} })()`)

  try {
    await new Promise<void>((r) => (control.webContents.isLoading() ? control.webContents.once('did-finish-load', () => r()) : r()))
    await sleep(500)

    const target = new BrowserWindow({ width: 480, height: 320, title: 'ScreenFlow Smoke Target', show: true })
    await target.loadURL('data:text/html,<title>ScreenFlow Smoke Target</title><body style="background:%2300a86b"><h1>target</h1></body>')
    await sleep(800)

    const list = await js<{ ok: boolean; screens: { id: string }[]; windows: { id: string; name: string }[] }>(
      'return window.screenflow.listSources({ includeThumbnails: true })'
    )
    check('lists screens', list.ok && list.screens.length > 0, list.screens?.length)
    check('lists windows', list.ok && list.windows.length > 0, list.windows?.length)
    check('control window excluded', !list.windows.some((w) => w.id === control.getMediaSourceId()))
    const targetSource = list.windows.find((w) => w.name === 'ScreenFlow Smoke Target')
    check('target window listed', !!targetSource)

    const fastList = await js<{ ok: boolean; windows: { id: string }[] }>(
      'return window.screenflow.listSources({ includeThumbnails: false })'
    )
    check('cheap 0x0 listSources works', fastList.ok && fastList.windows.length > 0, fastList.windows?.length)

    const run = (expr: string) =>
      js<{ status: string; code?: string; live: number; settings?: { width?: number; height?: number; frameRate?: number } }>(`
        const { sessionManager: m, engine: e } = window.__sf;
        ${expr};
        const s = m.getSnapshot();
        return { status: s.status, code: s.error?.code, live: e.liveTrackCount(),
                 settings: m.getStream()?.getVideoTracks()[0]?.getSettings() };`)

    const screen1 = JSON.stringify({ ...list.screens[0], thumbnailUrl: undefined })
    const s1 = await run(`await m.start(${screen1})`)
    check('screen capture starts at native res (no 1080p cap)', s1.status === 'sharing' && s1.live === 1 && (s1.settings?.width ?? 0) >= 1280, s1)
    const s2 = await run('await m.stop()')
    check('stop releases tracks', s2.status === 'idle' && s2.live === 0, s2)

    const win = JSON.stringify({ ...targetSource, thumbnailUrl: undefined, appIconUrl: undefined })
    const w1 = await run(`await m.start(${win})`)
    check('window capture starts', w1.status === 'sharing' && w1.live === 1, w1)
    const sw = await run(`await m.start(${screen1})`)
    check('switch source keeps one live track', sw.status === 'sharing' && sw.live === 1, sw)
    await run(`await m.start(${win})`)

    target.close()
    await sleep(2000)
    const ended = await run('')
    check('closed window -> SOURCE_ENDED, no fallback', ended.status === 'error' && ended.code === 'SOURCE_ENDED' && ended.live === 0, ended)

    const gone = await run(`m.clearError(); await m.start(${win})`)
    check('vanished source cannot be started', gone.status === 'error' && gone.code === 'SOURCE_NOT_FOUND' && gone.live === 0, gone)

    const raw = await js<string>(`
      try { const s = await navigator.mediaDevices.getDisplayMedia({ video: true }); s.getTracks().forEach(t => t.stop()); return 'granted' }
      catch (e) { return e.name }`)
    check('getDisplayMedia without prepare is denied', raw !== 'granted', raw)

    // --- M2.5 Direct Stream (No re-encode) + Borderless Projection checks ---
    const displays = await js<
      Array<{ id: string; isPrimary: boolean; physicalWidth: number; physicalHeight: number; scaleFactor: number }>
    >('return window.screenflow.listDisplays()')
    check('lists displays with physical dimensions', displays.length > 0 && displays.every((d) => d.physicalWidth > 0 && d.physicalHeight > 0), displays)
    const projDisplay = displays.find((d) => !d.isPrimary) ?? displays[0]!

    const listenersBefore = Object.values(IPC).reduce((sum, ch) => sum + ipcMain.listenerCount(ch), 0)

    const pOn = await js<{ status: string; projStatus: string; live: number; stats: { videoWidth: number; videoHeight: number } | null }>(`
      const { sessionManager: m, engine: e, projection: p } = window.__sf;
      m.clearError();
      await m.start(${screen1});
      await m.setProjection(true, ${JSON.stringify(projDisplay.id)});
      await new Promise(r => setTimeout(r, 400));
      const s = m.getSnapshot();
      return { status: s.status, projStatus: s.projectionOutput.status, live: e.liveTrackCount(), stats: p.getPlaybackStats?.() ?? null };`)
    check(
      'direct projection renders native frames with 1 live track',
      pOn.status === 'sharing' && pOn.projStatus === 'active' && pOn.live === 1 && (pOn.stats?.videoWidth ?? 0) >= 1280,
      pOn
    )

    const listDuringProj = await js<{ ok: boolean; windows: { name: string }[] }>('return window.screenflow.listSources({ includeThumbnails: false })')
    check('projection window excluded from sources', listDuringProj.ok && !listDuringProj.windows.some((w) => w.name === 'ScreenFlow Projection'))

    // 10x multi-monitor move accuracy + timing
    if (displays.length >= 2) {
      const otherDisplay = displays.find((d) => d.id !== projDisplay.id)!
      const moveTimes: number[] = []
      let exactMoves = 0
      for (let i = 0; i < 10; i++) {
        const dest = i % 2 === 0 ? otherDisplay : projDisplay
        const t0 = performance.now()
        await js(`await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(dest.id)})`)
        moveTimes.push(Math.round(performance.now() - t0))
        const actual = projection.getBounds()
        const expected = screen.getAllDisplays().find((d) => String(d.id) === dest.id)?.bounds
        if (actual && expected && actual.x === expected.x && actual.y === expected.y && actual.width === expected.width && actual.height === expected.height) {
          exactMoves++
        }
      }
      check('10x borderless display moves have 0px bounds error', exactMoves === 10, { exactMoves, moveTimesMs: moveTimes })
    }

    // 10x open/close projection window leak check
    for (let i = 0; i < 10; i++) {
      await js(`await window.__sf.sessionManager.setProjection(false, ${JSON.stringify(projDisplay.id)})`)
      await js(`await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(projDisplay.id)})`)
    }
    const pOff = await js<{ status: string; projStatus: string; live: number }>(`
      const { sessionManager: m, engine: e } = window.__sf;
      await m.setProjection(false, ${JSON.stringify(projDisplay.id)});
      const s = m.getSnapshot();
      return { status: s.status, projStatus: s.projectionOutput.status, live: e.liveTrackCount() };`)
    await sleep(200)
    const windowsAlive = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length
    const listenersAfter = Object.values(IPC).reduce((sum, ch) => sum + ipcMain.listenerCount(ch), 0)
    check(
      '10x projection toggle keeps capture alive, 1 BrowserWindow alive, no IPC listener leak',
      pOff.status === 'sharing' && pOff.projStatus === 'disabled' && pOff.live === 1 && windowsAlive === 1 && listenersAfter === listenersBefore,
      { pOff, windowsAlive, listenersBefore, listenersAfter }
    )

    // 50x start/stop stress loop
    const stress = await run(`await m.stop(); for (let i = 0; i < 50; i++) { await m.start(${screen1}); await m.stop(); }`)
    check('50x start/stop leaves 0 live tracks', stress.status === 'idle' && stress.live === 0, stress)
  } catch (err) {
    check('smoke harness', false, String(err))
  }

  const failed = results.filter((r) => !r.ok)
  console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 2))
  app.exit(failed.length ? 1 : 0)
}
