import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* S2 工作台：内容目录真实性、画面坐标基准与时间读数的同源规则。 */
let server, outline, geometry
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  outline = await server.ssrLoadModule('/src/features/workbench/model/contentOutline.ts')
  geometry = await server.ssrLoadModule('/src/features/workbench/model/previewGeometry.ts')
})
after(async () => { await server?.close() })

const wf = (id) => ({ id, nodes: [] })
const run = (workflowId, artifacts) => ({ workflowId, artifacts })
const art = (content, extra = {}) => ({ nodeId: 'n1', filename: 'out.json', kind: '', content, ...extra })

test('没有工作流或运行记录时只有整片，不编造分镜', () => {
  assert.deepEqual(outline.contentOutline([], []), { rows: [], source: null })
  assert.deepEqual(outline.contentOutline([wf('w1')], []), { rows: [], source: null })
})

test('产物不是可识别的结构（纯文本、无 scenes / stages）时仍只有整片', () => {
  const runs = [run('w1', [art('这是一段说明文字'), art(JSON.stringify({ title: '只有标题' }))])]
  assert.deepEqual(outline.contentOutline([wf('w1')], runs), { rows: [], source: null })
})

test('不属于本项目工作流的运行记录不参与目录', () => {
  const runs = [run('other', [art(JSON.stringify({ fps: 30, scenes: [{ name: 'A', from: 0, durationInFrames: 30 }] }))])]
  assert.equal(outline.contentOutline([wf('w1')], runs).source, null)
})

test('scene-spec 的帧号按产物自带 fps 换算成秒；没有 fps 就不给时间', () => {
  const spec = { type: 'scene-spec', fps: 30, scenes: [{ name: '街', from: 0, durationInFrames: 90 }, { name: '窗', from: 90, durationInFrames: 60 }] }
  const res = outline.contentOutline([wf('w1')], [run('w1', [art(JSON.stringify(spec))])])
  assert.equal(res.source, 'scene-spec')
  assert.deepEqual(res.rows.map((r) => [r.index, r.name, r.span]), [['01', '街', { from: 0, duration: 3 }], ['02', '窗', { from: 3, duration: 2 }]])
  const noFps = outline.contentOutline([wf('w1')], [run('w1', [art(JSON.stringify({ scenes: [{ name: '街', from: 0, durationInFrames: 90 }] }))])])
  assert.equal(noFps.rows[0].span, undefined)
})

test('画面内容区扣掉黑边：16:9 视频放进 4:3 框，上下各留黑边', () => {
  const rect = geometry.containedMediaRect({ left: 100, top: 50, width: 800, height: 600 }, 1920, 1080)
  assert.deepEqual(rect, { left: 100, top: 125, width: 800, height: 450 })
  assert.equal(geometry.containedMediaRect({ left: 0, top: 0, width: 800, height: 600 }, 0, 1080), null)
})

test('时间读数按毫秒四舍五入（31.95 不能显示成 31.949）', () => {
  assert.equal(geometry.formatMediaTime(31.95), '00:31.950')
  assert.equal(geometry.formatMediaTime(10 + 1 / 30), '00:10.033')
  assert.equal(geometry.formatMediaTime(-1), '00:00.000')
})
