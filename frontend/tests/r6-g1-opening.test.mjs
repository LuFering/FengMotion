import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
let server, of
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  of = await server.ssrLoadModule('/src/features/workbench/model/openingFrame.ts')
})
after(async () => { await server?.close() })

const W = 64, H = 36
function frame(paint) {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = paint(x, y); const i = (y * W + x) * 4
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255
  }
  return d
}

test('background-only frames have no subject: black, flat colour, smooth gradient', () => {
  for (const d of [
    frame(() => [0, 0, 0]),
    frame(() => [240, 236, 228]),
    frame((x, y) => [30 + x, 40 + y, 90]),
  ]) assert.equal(of.hasSubject(of.edgeRatio(d, W, H)), false)
})

test('a shape on a flat background counts as subject (three-square project after pop-in)', () => {
  const d = frame((x, y) => (x >= 10 && x < 18 && y >= 12 && y < 20) || (x >= 28 && x < 36 && y >= 12 && y < 20)
    ? [230, 80, 60] : [20, 22, 30])
  assert.ok(of.hasSubject(of.edgeRatio(d, W, H)))
  assert.equal(of.edgeRatio(new Uint8ClampedArray(4), W, H), 0)
})

test('pickOpening: first subject sample wins, else ~40% of duration (same as render card cover)', () => {
  assert.deepEqual(of.pickOpening([{ t: 0, subject: false }, { t: 0.25, subject: false }, { t: 0.5, subject: true }], 5), { t: 0.5, reason: 'subject' })
  assert.deepEqual(of.pickOpening([{ t: 0, subject: true }], 5), { t: 0, reason: 'subject' })
  assert.deepEqual(of.pickOpening([{ t: 0, subject: false }], 5), { t: 2, reason: 'fallback' })
  assert.deepEqual(of.pickOpening([], 3.3), { t: 1.32, reason: 'fallback' })
  assert.equal(of.pickOpening([], NaN), null)
  assert.equal(of.OPENING_FALLBACK_RATIO, 0.4)
})

test('rewindOnPlay only when still parked on the auto position', () => {
  assert.equal(of.rewindOnPlay(0.5, 0.5), true)
  assert.equal(of.rewindOnPlay(0.53, 0.5), true)
  assert.equal(of.rewindOnPlay(1.2, 0.5), false, 'user moved the playhead')
  assert.equal(of.rewindOnPlay(0, null), false)
  assert.equal(of.rewindOnPlay(0, 0), false)
})

test('top-bar render broadcasts project-rendered; monitor autoplays in live and film modes', () => {
  const render = read('src/features/workbench/hooks/stage/useProjectRender.ts')
  assert.match(render, /notifyProjectRendered\(projectId, result\.version\)/)
  const monitor = read('src/features/workbench/components/stage/WorkbenchMonitor.tsx')
  /* 自动播放不再在实时模式下直接放弃 */
  assert.doesNotMatch(monitor, /viewedPreview\.revision !== want \|\| tl\?\.meta\) return/)
  assert.match(monitor, /tl\.seekFrame\(0\)\s*\n\s*tl\.play\(\)/)
  /* 有声被拦 → 静音重试 */
  assert.match(monitor, /media\.muted = true/)
  /* 实时播放键走 toggleLive（先回 0） */
  assert.match(monitor, /onToggle: tl\?\.meta \? toggleLive : toggleFilm/)
  assert.match(monitor, /rewindOnPlay\(tl\.time, at\.t\)\) \{ tl\.seekFrame\(0\); tl\.play\(\); return \}/)
  assert.match(monitor, /onPlaybackKey = useEffectEvent[\s\S]*?if \(tl\) toggleLive\(\)/)
  const wb = read('src/features/workbench/Workbench.tsx')
  assert.match(wb, /onProjectRendered\(/)
  assert.match(wb, /setSelectedStageVisual\(null\)/)
})

test('film mode waits for loadeddata before positioning; timeline status dot carries text', () => {
  const monitor = read('src/features/workbench/components/stage/WorkbenchMonitor.tsx')
  assert.match(monitor, /addEventListener\('loadeddata', seekFilm, \{ once: true \}\)/)
  const head = read('src/features/workbench/components/timeline/TimelineHead.tsx')
  assert.match(head, /trackCount > 0 && !tracksVerified[\s\S]*?role="status"[\s\S]*?wb-tl-ref-dot[\s\S]*?轨道未核对/)
})

test('legacy canvas branches and review opinion writes are gone', () => {
  const wb = read('src/features/workbench/Workbench.tsx')
  for (const gone of ['canvasView', 'TaskDetailWorkspace', 'briefSection', '_reviewTab', 'selectedTaskRecordId']) assert.ok(!wb.includes(gone) || wb.includes(`删 ${gone}`) || gone === 'TaskDetailWorkspace' && /R6-G1 删 TaskDetailWorkspace/.test(wb), gone)
  const review = read('src/features/workbench/hooks/useWorkbenchReview.ts')
  assert.doesNotMatch(review, /\brecord\(request/)
})
