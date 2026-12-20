import { app, BrowserWindow, screen } from 'electron'
import type { ProjectionManager } from './projection/projectionManager'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = values.toSorted((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return Math.round(sorted[idx]! * 10) / 10
}

/**
 * Dev-only quantitative M2.5 benchmark (`npm run bench`).
 * Measures exact capture identity, SSIM (vs captured track frame), screen/window switch latency,
 * 10x display-move timing & bounds accuracy, and sustained 30s 60fps stability via requestVideoFrameCallback.
 */
export async function runBench(control: BrowserWindow, projection: ProjectionManager): Promise<void> {
  const js = <T>(code: string): Promise<T> => control.webContents.executeJavaScript(`(async () => { ${code} })()`)
  const report: Record<string, unknown> = {
    electron: process.versions.electron,
    chrome: process.versions.chrome
  }

  try {
    await new Promise<void>((r) => (control.webContents.isLoading() ? control.webContents.once('did-finish-load', () => r()) : r()))
    await sleep(500)

    // 1. Exact display & screen source identity
    const displays = await js<
      Array<{ id: string; label: string; bounds: { x: number; y: number; width: number; height: number }; physicalWidth: number; physicalHeight: number; scaleFactor: number; isPrimary: boolean }>
    >('return window.screenflow.listDisplays()')
    const sources0 = await js<{ ok: boolean; screens: Array<{ id: string; name: string; displayId?: string }>; windows: Array<{ id: string; name: string }> }>(
      'return window.screenflow.listSources({ includeThumbnails: false })'
    )
    report.displays = displays
    report.screenSources = sources0.screens

    const screenSettings: Array<Record<string, unknown>> = []
    for (const s of sources0.screens) {
      const srcJson = JSON.stringify({ ...s, type: 'screen' })
      const res = await js<{ status: string; settings?: Record<string, unknown> }>(`
        const { sessionManager: m } = window.__sf;
        await m.start(${srcJson});
        const settings = m.getStream()?.getVideoTracks()[0]?.getSettings();
        const status = m.getSnapshot().status;
        await m.stop();
        return { status, settings };
      `)
      screenSettings.push({ sourceId: s.id, name: s.name, displayId: s.displayId ?? null, ...res })
    }
    report.screenCaptureSettings = screenSettings

    const primary = screen.getPrimaryDisplay()
    const targetDisplay = displays.find((d) => !d.isPrimary) ?? displays[0]!

    // 2. Static test pattern window for SSIM (through real DirectProjectionOutput)
    const patternWin = new BrowserWindow({
      x: primary.bounds.x + 20,
      y: primary.bounds.y + 20,
      width: 960,
      height: 600,
      title: 'SF Bench Static',
      show: true
    })
    await patternWin.loadURL(
      'data:text/html,' +
        encodeURIComponent(`<!doctype html><title>SF Bench Static</title><body style="margin:0;background:#fff;overflow:hidden"><canvas id="c" width="960" height="600"></canvas><script>
        const g=document.getElementById('c').getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,960,600);
        for(let y=0;y<160;y++)for(let x=0;x<240;x++)if((x+y)%2===0){g.fillStyle='#000';g.fillRect(16+x,16+y,1,1)}
        g.fillStyle='#000';for(let x=0;x<240;x+=2)g.fillRect(280+x,16,1,160);
        g.font='12px Consolas,monospace';for(let y=210;y<580;y+=16)g.fillText('ScreenFlow SSIM static detail 1px ||| O0o il1I '+y,16,y);
        </script></body>`)
    )

    // Animated 60fps window for sustained motion + window switch latency
    const animWin = new BrowserWindow({
      x: primary.bounds.x + 80,
      y: primary.bounds.y + 80,
      width: 1120,
      height: 680,
      title: 'SF Bench Anim',
      show: true
    })
    await animWin.loadURL(
      'data:text/html,' +
        encodeURIComponent(`<!doctype html><title>SF Bench Anim</title><body style="margin:0;background:#111;overflow:hidden"><canvas id="c" width="1120" height="680"></canvas><script>
        const g=document.getElementById('c').getContext('2d');let f=0;
        function draw(){f++;g.fillStyle='#111';g.fillRect(0,0,1120,680);g.fillStyle='#4c8dff';g.fillRect((f*13)%1040,80,80,520);g.fillStyle='#fff';g.font='42px monospace';g.fillText('F '+f,32,64)}
        setInterval(draw, 16);</script></body>`)
    )
    await sleep(800)

    const listed = await js<{ windows: Array<{ id: string; name: string }> }>('return window.screenflow.listSources({ includeThumbnails: false })')
    const staticSrc = listed.windows.find((w) => w.name === 'SF Bench Static')
    const animSrc = listed.windows.find((w) => w.name === 'SF Bench Anim')
    const screenSrc0 = sources0.screens[0]

    // Measure SSIM through real DirectProjectionOutput (comparing Control captured track <video> vs Projection <video>)
    if (staticSrc) {
      const staticJson = JSON.stringify({ ...staticSrc, type: 'window' })
      report.ssimDirectPipeline = await js(`
        const { sessionManager: m, projection: p } = window.__sf;
        await m.start(${staticJson});
        await m.setProjection(true, ${JSON.stringify(targetDisplay.id)});
        await new Promise(r => setTimeout(r, 500));
        const pv = p.getVideoElement();
        const ref = document.createElement('video');
        ref.muted = true; ref.autoplay = true; ref.playsInline = true;
        ref.srcObject = m.getStream();
        await ref.play();
        await new Promise(r => setTimeout(r, 300));
        const w = ref.videoWidth, h = ref.videoHeight;
        const grab = (v) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(v, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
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
        return { note: 'SSIM vs captured track frame (not external screen pixels)', w, h, projW: pv.videoWidth, projH: pv.videoHeight, ssim: +(ssimSum/blocks).toFixed(5) };
      `)
    }

    // 3. Source-switch latency (screen and window separately)
    if (staticSrc && animSrc && screenSrc0) {
      const winB = JSON.stringify({ ...animSrc, type: 'window' })
      const scrA = JSON.stringify({ ...screenSrc0, type: 'screen' })
      const winLatencies: number[] = []
      const scrLatencies: number[] = []

      for (let i = 0; i < 5; i++) {
        // Measure switching to the animated window so rVFC fires on the first real new frame (never stalls on static WGC).
        const wMs = await js<number>(`
          const { sessionManager: m, projection: p } = window.__sf;
          const t0 = performance.now();
          await m.start(${winB});
          const pv = p.getVideoElement();
          await new Promise(r => {
            const t = setTimeout(r, 1500);
            if (pv) pv.requestVideoFrameCallback(() => { clearTimeout(t); r(); });
            else { clearTimeout(t); r(); }
          });
          return Math.round(performance.now() - t0);
        `)
        winLatencies.push(wMs)

        const sMs = await js<number>(`
          const { sessionManager: m, projection: p } = window.__sf;
          const t0 = performance.now();
          await m.start(${scrA});
          const pv = p.getVideoElement();
          await new Promise(r => {
            const t = setTimeout(r, 1500);
            if (pv) pv.requestVideoFrameCallback(() => { clearTimeout(t); r(); });
            else { clearTimeout(t); r(); }
          });
          return Math.round(performance.now() - t0);
        `)
        scrLatencies.push(sMs)
      }

      report.switchLatencyMs = {
        window: { samples: winLatencies, median: percentile(winLatencies, 50), p95: percentile(winLatencies, 95) },
        screen: { samples: scrLatencies, median: percentile(scrLatencies, 50), p95: percentile(scrLatencies, 95) }
      }
    }

    // 4. Display move timing & 0px accuracy (10x)
    if (displays.length >= 2) {
      const other = displays.find((d) => d.id !== targetDisplay.id)!
      const moveMs: number[] = []
      const mismatches: Array<{ i: number; actual: unknown; expected: unknown }> = []
      let exact = 0
      for (let i = 0; i < 10; i++) {
        const dest = i % 2 === 0 ? other : targetDisplay
        const t0 = performance.now()
        await js(`await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(dest.id)})`)
        await sleep(60)
        moveMs.push(Math.round((performance.now() - t0) * 10) / 10)
        const actual = projection.getBounds()
        const expected = screen.getAllDisplays().find((d) => String(d.id) === dest.id)?.bounds
        if (actual && expected && actual.x === expected.x && actual.y === expected.y && actual.width === expected.width && actual.height === expected.height) {
          exact++
        } else {
          mismatches.push({ i, actual, expected })
        }
      }
      report.displayMove10x = { exactBoundsCount: exact, total: 10, medianMs: percentile(moveMs, 50), p95Ms: percentile(moveMs, 95), samplesMs: moveMs, mismatches }
    } else {
      report.displayMove10x = { skipped: true, reason: 'Only 1 active display in electron.screen (enable Extend mode for 2-display test)' }
    }

    // 5. Sustained 30s 60fps stability via requestVideoFrameCallback (keep animWin uncovered on Primary while projecting to Secondary)
    const secondsArg = process.argv.find((a) => a.startsWith('--seconds='))
    const durationSec = secondsArg ? Math.max(5, Number(secondsArg.split('=')[1]) || 30) : 30
    if (animSrc) {
      await js(`await window.__sf.sessionManager.setProjection(true, ${JSON.stringify(targetDisplay.id)})`)
      animWin.show()
      animWin.moveTop()
      await sleep(200)
      const animJson = JSON.stringify({ ...animSrc, type: 'window' })
      report.sustained60fps = await js(`
        const { sessionManager: m, projection: p } = window.__sf;
        await m.start(${animJson});
        const pv = p.getVideoElement();
        const qBefore = pv.getVideoPlaybackQuality();
        const deltas = [];
        let last = null;
        let frames = 0;
        const endAt = performance.now() + ${durationSec * 1000};
        await new Promise((resolve) => {
          let done = false;
          const finish = () => { if (!done) { done = true; resolve(); } };
          const guard = setTimeout(finish, ${durationSec * 1000 + 2000});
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
        deltas.sort((a, b) => a - b);
        const p50 = deltas.length ? +(deltas[Math.floor(deltas.length * 0.5)]).toFixed(2) : 0;
        const p95 = deltas.length ? +(deltas[Math.floor(deltas.length * 0.95)]).toFixed(2) : 0;
        const dropped = qAfter.droppedVideoFrames - qBefore.droppedVideoFrames;
        const total = qAfter.totalVideoFrames - qBefore.totalVideoFrames;
        return {
          durationSec: ${durationSec},
          source: 'SF Bench Anim (1120x680 animated 60fps canvas)',
          videoWidth: pv.videoWidth,
          videoHeight: pv.videoHeight,
          rVfcFrames: frames,
          avgFps: +(frames / ${durationSec}).toFixed(1),
          frameIntervalMedianMs: p50,
          frameIntervalP95Ms: p95,
          playbackTotalFrames: total,
          playbackDroppedFrames: dropped,
          droppedPct: total > 0 ? +((dropped / total) * 100).toFixed(2) : 0
        };
      `)
    }

    await js('await window.__sf.sessionManager.stop()')
    patternWin.close()
    animWin.close()
  } catch (err) {
    report.error = String(err)
  }

  console.log('BENCH_RESULT ' + JSON.stringify(report, null, 2))
  app.exit(0)
}
