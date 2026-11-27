import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

/* N-FE-B：工作台的运行计时与制作中主预览都取后端创作任务（startedAt / progressFrame） */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, m, MonitorStageEmpty, MonitorVisual
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useActiveCreation.ts')
  ;({ MonitorStageEmpty } = await server.ssrLoadModule('/src/features/workbench/components/MonitorStageEmpty.tsx'))
  ;({ MonitorVisual } = await server.ssrLoadModule('/src/features/workbench/components/stage/MonitorVisual.tsx'))
})
after(async () => { await server?.close() })

const frame = { pass: 2, frame: 'f.jpg', updatedAt: '2026-11-27T01:00:30Z', etag: 'e1' }
const job = (over) => ({ requestId: 'r1', userMessageId: 'u1', state: 'running', createdAt: '2026-11-27T01:00:00Z', startedAt: '2026-11-27T01:00:05Z', progressFrame: frame, result: null, error: null, ...over })

test('没有运行中的任务返回 null', () => {
  assert.equal(m.activeCreationOf('p1', [job({ state: 'rendered' })]), null)
  assert.equal(m.activeCreationOf('p1', []), null)
})

test('计时起点用后端 startedAt，帧地址带 etag', () => {
  const a = m.activeCreationOf('p1', [job({})])
  assert.equal(a.runStartedAt, Date.parse('2026-11-27T01:00:05Z'))
  assert.equal(a.frame.pass, 2)
  assert.match(a.frameUrl, /\/projects\/p1\/creation-jobs\/r1\/progress-frame\?v=e1$/)
})

test('取最近创建的运行中任务', () => {
  const a = m.activeCreationOf('p1', [job({ requestId: 'old' }), job({ requestId: 'new', createdAt: '2026-11-27T02:00:00Z' }), job({ requestId: 'done', state: 'rendered', createdAt: '2026-11-27T03:00:00Z' })])
  assert.equal(a.requestId, 'new')
})

test('排队中：不计时、不出帧', () => {
  const a = m.activeCreationOf('p1', [job({ queued: true })])
  assert.equal(a.queued, true)
  assert.equal(a.runStartedAt, null)
  assert.equal(a.frame, null)
  assert.equal(a.frameUrl, null)
})

test('旧后端没有 startedAt：退回创建时间；缺 etag 的帧不用', () => {
  const a = m.activeCreationOf('p1', [job({ startedAt: null, progressFrame: { ...frame, etag: '' } })])
  assert.equal(a.runStartedAt, Date.parse('2026-11-27T01:00:00Z'))
  assert.equal(a.frameUrl, null)
})

const stage = (lastRunStatus = 'none') => ({ visuals: [], hasRun: false, requestOnly: false, lastRunStatus })
const progressFrame = { url: '/current-progress.jpg', caption: '第 2 轮检查 · 刚刚' }
const emptyMarkup = (props) => renderToStaticMarkup(createElement(MonitorStageEmpty, { stage: stage(), ...props }))

test('工作流尚无运行记录，真实任务的自检帧仍显示在主画面', () => {
  const html = emptyMarkup({ realRunning: true, progressFrame })
  assert.match(html, /class="wb-progress-frame"/)
  assert.match(html, /src="\/current-progress.jpg"/)
  assert.match(html, /正在制作 · 第 2 轮检查/)
  assert.doesNotMatch(html, /等待第一份画面|（演示）/)
})

test('真实任务没有帧时如实显示制作中，覆盖上一轮的待补充状态', () => {
  const html = emptyMarkup({ stage: stage('awaiting_info'), realRunning: true })
  assert.match(html, /正在制作第一份画面/)
  assert.match(html, /画面生成后在这里播放/)
  assert.doesNotMatch(html, /等待你补充制作要求|AI 将据此继续完善画面|（演示）/)
})

test('没有运行任务的待补充态不显示遗留过程帧', () => {
  const html = emptyMarkup({ stage: stage('awaiting_info'), realRunning: false, progressFrame })
  assert.match(html, /等待你补充制作要求/)
  assert.doesNotMatch(html, /wb-progress-frame|正在制作/)
})

test('失败、暂停和演示运行继续使用各自的真实状态文案', () => {
  assert.match(emptyMarkup({ stage: stage('failed') }), /制作遇到了问题/)
  assert.match(emptyMarkup({ stage: stage('cancelled') }), /已暂停这次制作/)
  assert.match(emptyMarkup({ stage: stage('running') }), /正在制作第一份画面（演示）/)
})

function visualTree(overrides = {}) {
  return MonitorVisual({
    inspector: { handlers: {} }, liveStage: 'film', stage: stage(),
    review: { brief: { original: '' }, corrections: [] }, usedResources: [],
    backendCapability: { status: 'supported' }, ...overrides,
  })
}
function descendants(node) {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(descendants)
  return [node, ...descendants(node.props?.children)]
}

test('真实帧先于任务列表到达时可展示，待补充态不会误覆盖运行中', () => {
  const empty = descendants(visualTree({ progressFrame, awaitingActive: true })).find(n => n.type === MonitorStageEmpty)
  assert.equal(empty.props.realRunning, true)
  assert.equal(empty.props.stage.lastRunStatus, 'none')
  assert.match(renderToStaticMarkup(empty), /wb-progress-frame/)
})

test('确实在等待补充时显示等待状态', () => {
  const empty = descendants(visualTree({ awaitingActive: true })).find(n => n.type === MonitorStageEmpty)
  assert.equal(empty.props.realRunning, false)
  assert.equal(empty.props.stage.lastRunStatus, 'awaiting_info')
})

test('新任务的帧不替换正在查看的旧版本或主动选择的素材', () => {
  const viewedPreview = { id: 'scene-v1', revision: 1, media: 'video', file: '/old-version.mp4' }
  for (const selected of [{ viewedPreview }, { selectedVisual: { id: 'asset:reference', file: '/reference.png' } }]) {
    const nodes = descendants(visualTree({ ...selected, progressFrame, sourceCreationBusy: true }))
    assert.equal(nodes.some(n => n.type === MonitorStageEmpty), false)
    assert.equal(nodes.some(n => n.props?.visual === viewedPreview || n.props?.item === selected.selectedVisual && selected.selectedVisual), true)
    const process = nodes.find(n => n.type === 'details' && n.props.className === 'wb-making-preview')
    assert.ok(process, '修改时保留旧版，同时给真实新帧的查看入口')
    assert.match(renderToStaticMarkup(process), /本轮最新制作画面，还未出片/)
  }
})
