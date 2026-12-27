// 在真实 Canvas 和 React Profiler 下模拟 60 fps 的 600 次时钟通知，无需工程或声音文件。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const { chromium } = createRequire(import.meta.url)('playwright')
const bundle = await build({
  bundle: true, write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"development"' },
  alias: { '@': resolve('src') }, loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
    import { Profiler } from 'react'
    import { createRoot } from 'react-dom/client'
    import { AudioWaveform } from '@/features/workbench/components/timeline/AudioWaveform'
    import { TimelineRows } from '@/features/workbench/components/timeline/TimelineRows'
    import { createPlaybackClock } from '@/features/workbench/model/playbackClock'
    const clock = createPlaybackClock()
    const audio = { status: 'ready', duration: 10, peaks: [0.3, 0.6, 0.8, 0.5], rms: [0.2, 0.3, 0.5, 0.1] }
    const counters = { commits: 0, clears: 0, resize: 0, mutations: 0 }
    const clear = CanvasRenderingContext2D.prototype.clearRect
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      counters.clears++
      return clear.apply(this, args)
    }
    window.ResizeObserver = class extends ResizeObserver {
      constructor(callback) { super(callback); counters.resize++ }
    }
    window.MutationObserver = class extends MutationObserver {
      constructor(callback) { super(callback); counters.mutations++ }
    }
    window.paintTest = { clock, counters }
    createRoot(document.querySelector('main')).render(
      <Profiler id="rows" onRender={() => counters.commits++}>
        <TimelineRows groups={[]} duration={10} fps={60} currentTime={0} laneWidth={600}
          clock={clock} videoUrl="" viewStart={0} viewEnd={10} hasMainFilm hasMix
          header={<>
            <AudioWaveform audio={audio} visibleStart={0} visibleEnd={10} clock={clock} />
            <span className="wb-tl-playhead" />
          </>} />
      </Profiler>
    )
  ` },
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.setContent('<main></main><style>canvas { display:block; width:600px; height:32px } canvas.is-played { color:#f00 }</style>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.waitForFunction(() => window.paintTest?.counters.clears > 0)
  const result = await page.evaluate(async () => {
    const { clock, counters } = window.paintTest
    const frame = () => new Promise(requestAnimationFrame)
    await frame()
    await frame()
    const before = { ...counters }
    for (let i = 1; i <= 600; i++) clock.setTime(i / 60)
    await frame()
    const after = { ...counters }
    const transform = document.querySelector('.wb-tl-playhead').style.transform
    const overlay = document.querySelector('.is-played')
    const progress = overlay.style.clipPath
    const pixels = overlay.getContext('2d').getImageData(0, 0, 600, 32).data
    const painted = pixels.some((value, index) => index % 4 === 3 && value > 0)
    document.documentElement.dataset.theme = 'light'
    await frame()
    return { before, after, transform, progress, painted, themed: counters.clears }
  })
  assert.ok(result.before.commits > 0 && result.before.clears > 0)
  assert.ok(result.before.resize > 0 && result.before.mutations > 0)
  assert.deepEqual(result.after, result.before)
  assert.equal(result.transform, 'translate3d(600px, 0px, 0px)')
  assert.match(result.progress, /^inset\(0(px|%)/)
  assert.equal(result.painted, true)
  assert.equal(result.themed, result.after.clears + 1)
  console.log('600 次时钟更新未触发轨道重绘、波形绘制或观察器重建，主题切换仍会重绘。')
} finally {
  await browser.close()
}
