import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { IPC } from '../shared/ipc'
import type { GateTimings } from './capture/displayMediaGate'
import type { ProjectionManager } from './projection/projectionManager'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const SCENARIO_TIMEOUT_MS = 10_000

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = values.toSorted((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return Math.round(sorted[idx]! * 10) / 10
}

function withTimeout<T>(label: string, ms: number, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}: TIMEOUT (${ms}ms)`)), ms)
    fn()
      .then((val) => {
        clearTimeout(timer)
        resolve(val)
      })
      .catch((err: unknown) => {
        clearTimeout(timer)
        reject(err)
      })
  })
}

function installKillSwitch(cleanup: () => void): () => void {
  let triggered = false
  const abort = (reason: string) => {
    if (triggered) return
    triggered = true
    console.warn(`[ScreenFlow Bench] Aborted (${reason}) — cleaning up projection, shortcut, and powerSaveBlocker...`)
    cleanup()
    app.exit(130)
  }

  const onSigInt = () => abort('SIGINT')
  const onSigTerm = () => abort('SIGTERM')
  const onData = () => abort('keypress')

  process.on('SIGINT', onSigInt)
  process.on('SIGTERM', onSigTerm)
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.once('data', onData)
  }

  return () => {
    process.removeListener('SIGINT', onSigInt)
    process.removeListener('SIGTERM', onSigTerm)
    if (process.stdin.isTTY) {
      process.stdin.removeListener('data', onData)
      process.stdin.setRawMode(false)
      process.stdin.pause()
    }
  }
}

export async function runBench(
  control: BrowserWindow,
  projection: ProjectionManager,
  mode: 'headless' | 'visual',
  getGateTimings?: () => GateTimings
): Promise<void> {
  const helperWindows: BrowserWindow[] = []
  const cleanupAll = () => {
    projection.close('closed')
    for (const w of helperWindows) {
      if (!w.isDestroyed()) w.close()
    }
  }
  const removeKillSwitch = installKillSwitch(cleanupAll)

  const js = <T>(code: string): Promise<T> => control.webContents.executeJavaScript(`(async () => { ${code} })()`)
  const report: Record<string, unknown> = {
    mode,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    passed: true
  }

  const runScenario = async (name: string, timeoutMs: number, fn: () => Promise<unknown>) => {
    try {
      const data = await withTimeout(name, timeoutMs, fn)
      report[name] = { ok: true, ...(typeof data === 'object' && data !== null ? data : { value: data }) }
    } catch (err) {
      report.passed = false
      report[name] = { ok: false, error: err instanceof Error ? err.message : String(err) }
      // Ensure projection & capture are stopped cleanly on failure/timeout
      await js('await window.__sf?.sessionManager?.stop?.()').catch(() => undefined)
      projection.close('closed')
    }
  }

  try {
    if (mode === 'visual') {
      console.log('CẢNH BÁO: bench:visual sẽ chiếm màn hình trong ~15 giây. Nhấn phím bất kỳ hoặc Ctrl+C để huỷ.')
      for (let sec = 5; sec >= 1; sec--) {
        console.log(`Bắt đầu sau ${sec}s...`)
        await sleep(1000)
      }
    }

    await withTimeout('control-load', SCENARIO_TIMEOUT_MS, () =>
      new Promise<void>((r) => (control.webContents.isLoading() ? control.webContents.once('did-finish-load', () => r()) : r()))
    )
    await sleep(300)

    const displays = await js<
      Array<{
        id: string
        label: string
        bounds: { x: number; y: number; width: number; height: number }
        physicalWidth: number
        physicalHeight: number
        scaleFactor: number
        isPrimary: boolean
      }>
    >('return window.screenflow.listDisplays()')
    report.displays = displays

    const envDisplayId = process.env['SCREENFLOW_BENCH_DISPLAY_ID']
    const preferredDisplay =
      (envDisplayId ? displays.find((d) => d.id === envDisplayId) : undefined) ??
      displays.find((d) => !d.isPrimary) ??
      displays[0]!
    report.targetDisplayId = preferredDisplay.id

    const sources0 = await js<{ ok: boolean; screens: Array<{ id: string; name: string; displayId?: string }>; windows: Array<{ id: string; name: string }> }>(
      'return window.screenflow.listSources({ includeThumbnails: false })'
    )
    report.screenSources = sources0.screens

    if (mode === 'headless') {
      // Tier 2 (non-invasive): place static source on secondary/override display with skipTaskbar & no focus; projection stays show:false.
      const helperDisplay = screen.getAllDisplays().find((d) => String(d.id) === preferredDisplay.id) ?? screen.getPrimaryDisplay()
      const patternWin = new BrowserWindow({
        x: helperDisplay.bounds.x + 20,
        y: helperDisplay.bounds.y + 20,
        width: 960,
        height: 600,
        title: 'SF Bench Static',
        show: false,
        focusable: false,
        skipTaskbar: true,
        webPreferences: { backgroundThrottling: false }
      })
      helperWindows.push(patternWin)
      await patternWin.loadURL(
        'data:text/html,' +
          encodeURIComponent(`<!doctype html><title>SF Bench Static</title><body style="margin:0;background:#fff;overflow:hidden"><canvas id="c" width="960" height="600"></canvas><script>
          const g=document.getElementById('c').getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,960,600);
          for(let y=0;y<160;y++)for(let x=0;x<240;x++)if((x+y)%2===0){g.fillStyle='#000';g.fillRect(16+x,16+y,1,1)}
          g.fillStyle='#000';for(let x=0;x<240;x+=2)g.fillRect(280+x,16,1,160);
          g.font='12px Consolas,monospace';for(let y=210;y<580;y+=16)g.fillText('ScreenFlow SSIM static detail 1px ||| O0o il1I '+y,16,y);
          </script></body>`)
      )
      patternWin.showInactive()
      await sleep(500)

      // Scenario 1: Native first-frame resolution for each screen source (real videoWidth x videoHeight, not getSettings cap)
      await runScenario('screenFirstFrameResolution', SCENARIO_TIMEOUT_MS, async () => {
        const items: Array<Record<string, unknown>> = []
        for (const s of sources0.screens) {
          const srcJson = JSON.stringify({ ...s, type: 'screen' })
          const res = await js<{ videoWidth: number; videoHeight: number }>(`
            const { sessionManager: m } = window.__sf;
            await m.start(${srcJson});
            const v = document.createElement('video');
            v.muted = true; v.autoplay = true; v.playsInline = true;
            v.srcObject = m.getStream();
            await v.play();
            await new Promise(r => { const t = setTimeout(r, 1500); v.requestVideoFrameCallback(() => { clearTimeout(t); r(); }); });
            const out = { videoWidth: v.videoWidth, videoHeight: v.videoHeight };
            v.srcObject = null;
            await m.stop();
            return out;
          `)
          const matchedDisplay = displays.find((d) => d.id === s.displayId)
          items.push({
            sourceId: s.id,
            displayId: s.displayId ?? null,
            expectedPhysical: matchedDisplay ? `${matchedDisplay.physicalWidth}x${matchedDisplay.physicalHeight}` : null,
            actualFrame: `${res.videoWidth}x${res.videoHeight}`,
            exactMatch: matchedDisplay ? res.videoWidth === matchedDisplay.physicalWidth && res.videoHeight === matchedDisplay.physicalHeight : false
          })
        }
        return { screens: items }
      })

      // Scenario 2: SSIM through real DirectProjectionOutput (vs captured track frame)
      const listed = await js<{ windows: Array<{ id: string; name: string }> }>('return window.screenflow.listSources({ includeThumbnails: false })')
      const staticSrc = listed.windows.find((w) => w.name === 'SF Bench Static')
      await runScenario('ssimDirectPipeline', SCENARIO_TIMEOUT_MS, async () => {
        if (!staticSrc) throw new Error('SF Bench Static window not found')
        const staticJson = JSON.stringify({ ...staticSrc, type: 'window' })
        return js(`
          const { sessionManager: m, projection: p } = window.__sf;
          await m.start(${staticJson});
          await m.setProjection(true, ${JSON.stringify(preferredDisplay.id)});
          await new Promise(r => setTimeout(r, 400));
          const pv = p.getVideoElement();
          const ref = document.createElement('video');
          ref.muted = true; ref.autoplay = true; ref.playsInline = true;
          ref.srcObject = m.getStream();
          await ref.play();
          await new Promise(r => setTimeout(r, 300));
          const w = ref.videoWidth, h = ref.videoHeight;
          if (!pv || pv.videoWidth === 0 || pv.videoHeight === 0 || w === 0 || h === 0) {
            await m.stop();
            throw new Error('Zero-sized video frame: ref=' + w + 'x' + h + ', proj=' + (pv?.videoWidth ?? 0) + 'x' + (pv?.videoHeight ?? 0));
          }
          const grab = (v) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(v, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
          const projW = pv.videoWidth, projH = pv.videoHeight;
          const a = grab(ref), b = grab(pv);
          ref.srcObject = null;
          const C1 = (0.01*255)**2, C2 = (0.03*255)**2;
          const luma = (d, i) => 0.299*d[i] + 0.587*d[i+1] + 0.114*d[i+2];
          let ssimSum = 0, blocks = 0;
          for (let by = 0; by + 8 <= h; by += 8) for (let bx = 0; bx + 8 <= w; bx += 8) {
            let ma = 0, mb = 0;
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = ((by+y)*w+bx+x)*4; ma += luma(a,i); mb += luma(b,i); }
            ma /= 64; mb /= 64; let va = 0, vb = 0, cov = 0;
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = ((by+y)*w+bx+x)*4; const da = luma(a,i)-ma, db = luma(b,i)-mb; va += da*da; vb += db*db; cov += da*db; }
            va /= 63; vb /= 63; cov /= 63;
            ssimSum += ((2*ma*mb+C1)*(2*cov+C2))/((ma*ma+mb*mb+C1)*(va+vb+C2)); blocks++;
          }
          await m.stop();
          return { note: 'No-loss check vs captured track frame (not external screen pixels)', w, h, projW, projH, ssim: +(ssimSum/blocks).toFixed(5) };
        `)
      })

      // Scenario 3: 10x projection toggle leak check
      const screen0Json = JSON.stringify({ ...sources0.screens[0], type: 'screen' })
      await runScenario('leakToggle10x', SCENARIO_TIMEOUT_MS, async () => {
        const listenersBefore = Object.values(IPC).reduce((sum, ch) => sum + ipcMain.listenerCount(ch), 0)
        await js(`await window.__sf.sessionManager.start(${screen0Json})`)
        for (let i = 0; i < 10; i++) {
          await js(`await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(preferredDisplay.id)})`)
          await js(`await window.__sf.sessionManager.setProjection(false, ${JSON.stringify(preferredDisplay.id)})`)
        }
        await sleep(150)
        const live = await js<number>('return window.__sf.engine.liveTrackCount()')
        await js('await window.__sf.sessionManager.stop()')
        const windowsAlive = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && !helperWindows.includes(w)).length
        const listenersAfter = Object.values(IPC).reduce((sum, ch) => sum + ipcMain.listenerCount(ch), 0)
        if (live !== 1 || windowsAlive !== 1 || listenersAfter !== listenersBefore) {
          throw new Error(`Leak detected: live=${live}, windowsAlive=${windowsAlive}, listeners=${listenersBefore}->${listenersAfter}`)
        }
        return { liveDuringToggle: live, windowsAlive, listenersBefore, listenersAfter }
      })

      // Scenario 4: start/stop leak check (default 10x in fast headless; 50x with --stress50)
      const stressCount = process.argv.includes('--stress50') ? 50 : 10
      await runScenario(`leakStartStop${stressCount}x`, stressCount === 50 ? 150_000 : 35_000, async () => {
        const live = await js<number>(`
          const { sessionManager: m, engine: e } = window.__sf;
          for (let i = 0; i < ${stressCount}; i++) { await m.start(${screen0Json}); await m.stop(); }
          return e.liveTrackCount();
        `)
        if (live !== 0) throw new Error(`Leaked ${live} live tracks after ${stressCount}x start/stop`)
        return { iterations: stressCount, liveTracksAfter: live }
      })

      // Scenario 5 (Part B): Unthrottled 60fps sustained 30s measurement (backgroundThrottling=false, uncovered on secondary display)
      const secArg = process.argv.find((a) => a.startsWith('--seconds='))
      const durationSec = secArg ? Math.max(5, Number(secArg.split('=')[1]) || 30) : 30
      await runScenario('sustained60fps', (durationSec + 15) * 1000, async () => {
        const animWin = new BrowserWindow({
          x: helperDisplay.bounds.x + 40,
          y: helperDisplay.bounds.y + 40,
          width: 1120,
          height: 680,
          title: 'SF Bench Anim 60fps',
          show: false,
          focusable: false,
          skipTaskbar: true,
          webPreferences: { backgroundThrottling: false }
        })
        helperWindows.push(animWin)
        await animWin.loadURL(
          'data:text/html,' +
            encodeURIComponent(`<!doctype html><title>SF Bench Anim 60fps</title><body style="margin:0;background:#111;overflow:hidden"><canvas id="c" width="1120" height="680"></canvas><script>
            const g=document.getElementById('c').getContext('2d');
            window.__produced = 0; window.__startMs = performance.now();
            function loop(){
              window.__produced++;
              const f = window.__produced;
              g.fillStyle='#111'; g.fillRect(0,0,1120,680);
              g.fillStyle='#4c8dff'; g.fillRect((f*13)%1040,80,80,520);
              g.fillStyle='#fff'; g.font='42px monospace'; g.fillText('Frame '+f,32,64);
              requestAnimationFrame(loop);
            }
            requestAnimationFrame(loop);</script></body>`)
        )
        animWin.showInactive()
        await sleep(500)

        const allWins = await js<{ windows: Array<{ id: string; name: string }> }>('return window.screenflow.listSources({ includeThumbnails: false })')
        const animSrc = allWins.windows.find((w) => w.name === 'SF Bench Anim 60fps')
        if (!animSrc) throw new Error('SF Bench Anim 60fps window not found')

        const animJson = JSON.stringify({ ...animSrc, type: 'window' })
        const prodBefore = await animWin.webContents.executeJavaScript('window.__produced')
        const tMeasureStart = performance.now()

        const stats = await js<{
          videoWidth: number
          videoHeight: number
          receivedFrames: number
          avgFps: number
          frameIntervalMedianMs: number
          frameIntervalP95Ms: number
          playbackTotalFrames: number
          playbackDroppedFrames: number
          droppedPct: number
        }>(`
          const { sessionManager: m, projection: p } = window.__sf;
          await m.start(${animJson});
          await m.setProjection(true, ${JSON.stringify(preferredDisplay.id)});
          await new Promise(r => setTimeout(r, 300));
          const pv = p.getVideoElement();
          if (!pv) throw new Error('Projection video element missing');
          const qBefore = pv.getVideoPlaybackQuality();
          const deltas = [];
          let last = null;
          let frames = 0;
          const endAt = performance.now() + ${durationSec * 1000};
          await new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; resolve(); } };
            const guard = setTimeout(finish, ${durationSec * 1000 + 3000});
            const tick = (now) => {
              if (done) return;
              if (last !== null) deltas.push(now - last);
              last = now;
              frames++;
              if (now >= endAt) { clearTimeout(guard); finish(); }
              else pv.requestVideoFrameCallback(tick);
            };
            pv.requestVideoFrameCallback(tick);
          });
          const qAfter = pv.getVideoPlaybackQuality();
          const videoWidth = pv.videoWidth;
          const videoHeight = pv.videoHeight;
          await m.stop();
          deltas.sort((a, b) => a - b);
          const p50 = deltas.length ? +(deltas[Math.floor(deltas.length * 0.5)]).toFixed(2) : 0;
          const p95 = deltas.length ? +(deltas[Math.floor(deltas.length * 0.95)]).toFixed(2) : 0;
          const dropped = qAfter.droppedVideoFrames - qBefore.droppedVideoFrames;
          const total = qAfter.totalVideoFrames - qBefore.totalVideoFrames;
          return {
            videoWidth,
            videoHeight,
            receivedFrames: frames,
            avgFps: +(frames / ${durationSec}).toFixed(1),
            frameIntervalMedianMs: p50,
            frameIntervalP95Ms: p95,
            playbackTotalFrames: total,
            playbackDroppedFrames: dropped,
            droppedPct: total > 0 ? +((dropped / total) * 100).toFixed(2) : 0
          };
        `)

        const elapsedSec = (performance.now() - tMeasureStart) / 1000
        const prodAfter = await animWin.webContents.executeJavaScript('window.__produced')
        const sourceProducedFps = +((prodAfter - prodBefore) / elapsedSec).toFixed(1)
        const expectedFrames = Math.round(Math.min(60, sourceProducedFps) * durationSec)
        const sufficientFrames = expectedFrames > 0 && stats.receivedFrames >= expectedFrames * 0.8
        const verdict = !sufficientFrames ? 'CHƯA ĐO ĐƯỢC' : stats.droppedPct < 2 ? 'PASS' : 'FAIL'

        if (!animWin.isDestroyed()) animWin.close()
        return {
          verdict,
          durationSec,
          source: '1120x680 Canvas rAF (backgroundThrottling=false, uncovered on secondary display)',
          sourceProducedFps,
          expectedFrames,
          ...stats
        }
      })

      // Scenario 6 (Part D): Source-switch phase breakdown (Screen vs Window separately, 5 switches each)
      await runScenario('switchLatencyPhases', 35_000, async () => {
        const animWin = new BrowserWindow({
          x: helperDisplay.bounds.x + 60,
          y: helperDisplay.bounds.y + 60,
          width: 960,
          height: 600,
          title: 'SF Bench Switch Anim',
          show: false,
          focusable: false,
          skipTaskbar: true,
          webPreferences: { backgroundThrottling: false }
        })
        helperWindows.push(animWin)
        await animWin.loadURL(
          'data:text/html,' +
            encodeURIComponent(`<!doctype html><title>SF Bench Switch Anim</title><body style="margin:0;background:#111;overflow:hidden"><canvas id="c" width="960" height="600"></canvas><script>
            const g=document.getElementById('c').getContext('2d');let f=0;
            function loop(){f++;g.fillStyle='#111';g.fillRect(0,0,960,600);g.fillStyle='#46c97a';g.fillRect((f*11)%880,60,80,480);requestAnimationFrame(loop)}
            requestAnimationFrame(loop);</script></body>`)
        )
        animWin.showInactive()
        await sleep(400)

        const allWins = await js<{ windows: Array<{ id: string; name: string }> }>('return window.screenflow.listSources({ includeThumbnails: false })')
        const animSrc = allWins.windows.find((w) => w.name === 'SF Bench Switch Anim')
        if (!animSrc) throw new Error('SF Bench Switch Anim not found')

        const winJson = JSON.stringify({ ...animSrc, type: 'window' })
        await js(`
          await window.__sf.sessionManager.start(${screen0Json});
          await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(preferredDisplay.id)});
        `)

        const measureSwitch = async (targetJson: string) => {
          const r = await js<{ totalMs: number; prepareMs: number; getDisplayMediaMs: number; firstFrameMs: number }>(`
            const { sessionManager: m, engine: e, projection: p } = window.__sf;
            const t0 = performance.now();
            await m.start(${targetJson});
            const tAfterStart = performance.now();
            const pv = p.getVideoElement();
            await new Promise(res => {
              const guard = setTimeout(res, 1500);
              if (pv) pv.requestVideoFrameCallback(() => { clearTimeout(guard); res(); });
              else { clearTimeout(guard); res(); }
            });
            const tEnd = performance.now();
            const et = e.getLastTimings();
            return {
              totalMs: Math.round((tEnd - t0) * 10) / 10,
              prepareMs: et.prepareMs,
              getDisplayMediaMs: et.getDisplayMediaMs,
              firstFrameMs: Math.round((tEnd - tAfterStart) * 10) / 10
            };
          `)
          const gt = getGateTimings?.() ?? { prepareGetSourcesMs: 0, consumeGetSourcesMs: 0 }
          return { ...r, ...gt }
        }

        const winSamples: Array<Awaited<ReturnType<typeof measureSwitch>>> = []
        const scrSamples: Array<Awaited<ReturnType<typeof measureSwitch>>> = []
        for (let i = 0; i < 5; i++) {
          winSamples.push(await measureSwitch(winJson))
          scrSamples.push(await measureSwitch(screen0Json))
        }

        await js('await window.__sf.sessionManager.stop()')
        if (!animWin.isDestroyed()) animWin.close()

        const summarize = (list: typeof winSamples) => ({
          totalMs: { median: percentile(list.map((x) => x.totalMs), 50), p95: percentile(list.map((x) => x.totalMs), 95) },
          getSources1Ms: { median: percentile(list.map((x) => x.prepareGetSourcesMs), 50), p95: percentile(list.map((x) => x.prepareGetSourcesMs), 95) },
          getSources2Ms: { median: percentile(list.map((x) => x.consumeGetSourcesMs), 50), p95: percentile(list.map((x) => x.consumeGetSourcesMs), 95) },
          getDisplayMediaMs: { median: percentile(list.map((x) => x.getDisplayMediaMs), 50), p95: percentile(list.map((x) => x.getDisplayMediaMs), 95) },
          firstFrameMs: { median: percentile(list.map((x) => x.firstFrameMs), 50), p95: percentile(list.map((x) => x.firstFrameMs), 95) }
        })

        return { window: summarize(winSamples), screen: summarize(scrSamples) }
      })
    } else {
      // Tier 3 (visual, invasive — ONLY run when user explicitly runs `npm run bench:visual`)
      const screen0Json = JSON.stringify({ ...sources0.screens[0], type: 'screen' })
      await runScenario('visualDisplayMove10x', 20_000, async () => {
        await js(`
          await window.__sf.sessionManager.start(${screen0Json});
          await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(preferredDisplay.id)});
        `)
        const targetList = envDisplayId
          ? [preferredDisplay]
          : displays.length >= 2
            ? [displays.find((d) => d.id !== preferredDisplay.id)!, preferredDisplay]
            : [preferredDisplay]

        const moveMs: number[] = []
        const mismatches: Array<{ i: number; actual: unknown; outer?: unknown; expected: unknown }> = []
        let exact = 0
        for (let i = 0; i < 10; i++) {
          const dest = targetList[i % targetList.length]!
          const t0 = performance.now()
          await js(`await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(dest.id)})`)
          await sleep(60)
          moveMs.push(Math.round((performance.now() - t0) * 10) / 10)
          const actual = projection.getContentBounds()
          const outer = projection.getBounds()
          const expected = screen.getAllDisplays().find((d) => String(d.id) === dest.id)?.bounds
          if (actual && expected && actual.x === expected.x && actual.y === expected.y && actual.width === expected.width && actual.height === expected.height) {
            exact++
          } else {
            mismatches.push({ i, actual, outer, expected })
          }
        }
        await js('await window.__sf.sessionManager.stop()')
        return { exactBoundsCount: exact, total: 10, medianMs: percentile(moveMs, 50), p95Ms: percentile(moveMs, 95), mismatches }
      })
    }
  } finally {
    removeKillSwitch()
    cleanupAll()
  }

  console.log('BENCH_RESULT ' + JSON.stringify(report, null, 2))
  app.exit(report.passed ? 0 : 1)
}
