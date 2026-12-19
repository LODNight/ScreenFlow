import { app, BrowserWindow } from 'electron'

/**
 * Dev-only end-to-end check (`npm run smoke`). Drives the real renderer
 * SessionManager/CaptureEngine through the real IPC + display-media gate on
 * this Windows machine, prints JSON results and exits non-zero on failure.
 */
export async function runSmoke(control: BrowserWindow): Promise<void> {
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

    const screen = JSON.stringify({ ...list.screens[0], thumbnailUrl: undefined })
    const s1 = await run(`await m.start(${screen})`)
    check('screen capture starts', s1.status === 'sharing' && s1.live === 1, s1)
    const s2 = await run('await m.stop()')
    check('stop releases tracks', s2.status === 'idle' && s2.live === 0, s2)

    const win = JSON.stringify({ ...targetSource, thumbnailUrl: undefined, appIconUrl: undefined })
    const w1 = await run(`await m.start(${win})`)
    check('window capture starts', w1.status === 'sharing' && w1.live === 1, w1)
    const sw = await run(`await m.start(${screen})`)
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

    const loop = await run(`m.clearError(); for (let i = 0; i < 20; i++) { await m.start(${screen}); await m.stop(); }`)
    check('20x start/stop leaves no live tracks', loop.status === 'idle' && loop.live === 0, loop)
  } catch (err) {
    check('smoke harness', false, String(err))
  }

  const failed = results.filter((r) => !r.ok)
  console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 2))
  app.exit(failed.length ? 1 : 0)
}
