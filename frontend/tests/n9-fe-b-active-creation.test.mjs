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

test('回复区间可展开首尾帧，紧凑态只取一帧，无权限时仍能定位', async () => {
  const { MessageFilmstrip } = await server.ssrLoadModule('/src/features/workbench/components/rightpanel/MessageFilmstrip.tsx')
  const render = props => renderToStaticMarkup(createElement(MessageFilmstrip, {
    src: '/film.mp4', label: 'v2', duration: 10, fps: 30, text: '看 00:02.0–00:04.5',
    onSeek() {}, ...props,
  }))
  const compact = render({ onReference() {} })
  assert.equal(compact.match(/<canvas/g)?.length, 1)
  assert.match(compact, /定位到当前成片 v2/)
  assert.match(compact, /展开片段/)
  assert.match(compact, /静音回看片段/)
  assert.match(compact, /引用选段/)
  assert.doesNotMatch(compact, /<video/)
  const readOnly = render({})
  assert.match(readOnly, /定位到当前成片 v2/)
  assert.match(readOnly, /静音回看片段/)
  assert.doesNotMatch(readOnly, /引用选段/)
  for (const text of ['只看 00:02', '00:02–00:11', '00:04–00:04', '[示例](https://example.com/00:02–00:04)', '`00:02–00:04`']) {
    assert.equal(render({ text }), '')
  }
})

test('右开区间末帧取下一个切点前的最后一帧，帧率未知时保留在区间内', async () => {
  const { lastFrameOfRange } = await server.ssrLoadModule('/src/features/workbench/components/timeline/timelineDisplay.ts')
  assert.equal(lastFrameOfRange(2, 4.5, 30), 134 / 30)
  assert.equal(lastFrameOfRange(2, 4.51, 30), 4.5)
  assert.equal(lastFrameOfRange(4.501, 4.51, 30), 4.501)
  assert.equal(lastFrameOfRange(2, 4.5), 4.499)
})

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

test('已受理停止：即使排队标志尚未刷新也只显示停止中', () => {
  const active = m.activeCreationOf('p1', [job({ state: 'cancelling', queued: true })])
  assert.equal(active.cancelling, true)
  assert.equal(active.queued, false)
  assert.equal(m.activeCreationOf('p1', [job({})]).cancelling, false)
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

test('空项目不重复提示填写要求，等待时显示中性入口，制作中隐藏入口', () => {
  const actions = { onOtherDirection: () => {} }
  assert.doesNotMatch(emptyMarkup(actions), /填写制作要求/)
  assert.ok(emptyMarkup({ ...actions, stage: stage('awaiting_info') }).includes('查看回复</button>'))
  assert.doesNotMatch(emptyMarkup({ ...actions, realRunning: true }), /wb-start-brief/)
  assert.doesNotMatch(emptyMarkup({}), /wb-start-brief/)
})

test('真实任务收到自检帧时主画面不再切为 QA 过程图片画廊，稳定展示极简制作中态', () => {
  const html = emptyMarkup({ realRunning: true, progressFrame })
  assert.match(html, /正在创作首版画面/)
  assert.doesNotMatch(html, /wb-progress-frame|wb-progress-strip|\/current-progress\.jpg/)
  assert.doesNotMatch(html, /等待第一份画面|（演示）|已执行|段思考|已运行/)
})

test('真实任务没有帧时如实显示极简制作中，覆盖上一轮的待补充状态', () => {
  const html = emptyMarkup({ stage: stage('awaiting_info'), realRunning: true })
  assert.match(html, /正在创作首版画面/)
  assert.doesNotMatch(html, /等待你补充制作要求|AI 将据此继续完善画面|（演示）|画面生成后在这里播放/)
})

test('没有运行任务的待补充态不显示遗留过程帧', () => {
  const html = emptyMarkup({ stage: stage('awaiting_info'), realRunning: false, progressFrame })
  assert.match(html, /查看对话中的回复/)
  assert.doesNotMatch(html, /wb-progress-frame|正在创作首版画面/)
})

test('失败、暂停和项目运行使用各自的真实状态文案', () => {
  assert.match(emptyMarkup({ stage: stage('failed') }), /制作遇到了问题/)
  assert.match(emptyMarkup({ stage: stage('cancelled') }), /已暂停这次制作/)
  assert.match(emptyMarkup({ stage: stage('running') }), /工作流执行中/)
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

test('真实帧先于任务列表到达时仍按制作中态处理，待补充态不会误覆盖运行中', () => {
  const empty = descendants(visualTree({ progressFrame, awaitingActive: true })).find(n => n.type === MonitorStageEmpty)
  assert.equal(empty.props.realRunning, true)
  assert.equal(empty.props.stage.lastRunStatus, 'none')
  const html = renderToStaticMarkup(empty)
  assert.match(html, /正在创作首版画面/)
  assert.doesNotMatch(html, /wb-progress-frame|查看对话中的回复/)
})

test('确实在等待补充时显示等待状态', () => {
  const empty = descendants(visualTree({ awaitingActive: true })).find(n => n.type === MonitorStageEmpty)
  assert.equal(empty.props.realRunning, false)
  assert.equal(empty.props.stage.lastRunStatus, 'awaiting_info')
})

test('新任务的帧不替换正在查看的旧版本或主动选择的素材，也不弹出右下角过程图浮窗', () => {
  const viewedPreview = { id: 'scene-v1', revision: 1, media: 'video', file: '/old-version.mp4' }
  for (const selected of [{ viewedPreview }, { selectedVisual: { id: 'asset:reference', file: '/reference.png' } }]) {
    const nodes = descendants(visualTree({ ...selected, progressFrame, sourceCreationBusy: true }))
    assert.equal(nodes.some(n => n.type === MonitorStageEmpty), false)
    assert.equal(nodes.some(n => n.props?.visual === viewedPreview || n.props?.item === selected.selectedVisual && selected.selectedVisual), true)
    const process = nodes.find(n => n.type === 'details' && n.props.className === 'wb-making-preview')
    assert.equal(process, undefined, '不再弹出右下角 QA 过程图抽屉')
  }
})

test('activeCreationOf 仍保留过程帧元数据解析供后台/兼容调用，主舞台不渲染图片胶片条', () => {
  const f1 = { pass: 0, frame: '05.png', updatedAt: '2026-11-27T01:01:00Z', etag: 'e5', label: '画面样图 05', key: 'sketches__05.png' }
  const f2 = { pass: 0, frame: 'character-sheet.png', updatedAt: '2026-11-27T01:00:30Z', etag: 'ec', label: '角色设定表', key: 'root__character-sheet.png' }
  const a = m.activeCreationOf('p1', [job({ progressFrame: f1, progressFrames: [f1, f2] })])
  assert.equal(a.frames.length, 2)
  assert.match(a.frames[1].url, /frame=root__character-sheet\.png/)
  const html = emptyMarkup({
    realRunning: true,
    progressFrame: { url: a.frameUrl, caption: '画面样图 05 · 刚刚' },
    progressFrames: [
      { key: f1.key, url: a.frames[0].url, caption: '画面样图 05 · 刚刚', shortLabel: '画面样图 05' },
      { key: f2.key, url: a.frames[1].url, caption: '角色设定表 · 刚刚', shortLabel: '角色设定表' },
    ],
  })
  assert.doesNotMatch(html, /wb-progress-strip|wb-progress-frame/)
  assert.match(html, /正在创作首版画面/)
})

test('画幅容器在空态、制作中与启动实时预览间保持连续，失败和待补充保留对应状态卡', () => {
  const options = { projectName: '新工程', framing: { key: 'p', project: { width: 1080, height: 1920, fps: 29.97, targetDurationMs: 15000 }, hasSettings: true, showChat: false, onSave() {} } }
  const html = emptyMarkup(options)
  assert.match(html, /画面预览/)
  assert.match(html, /画面规格/)
  assert.match(html, /9:16.*1080 × 1920 · 29\.97 fps · 15 秒/)
  assert.doesNotMatch(html, /新工程|填写制作要求|将画幅加入草稿|加入制作要求|打开对话/)
  assert.match(emptyMarkup({ ...options, framing: { ...options.framing, showChat: true }, onOtherDirection() {} }), /打开对话/)
  const runningHtml = emptyMarkup({ ...options, stage: stage('running') })
  assert.match(runningHtml, /wb-framing-paper/)
  assert.match(runningHtml, /data-busy="running"/)
  assert.match(runningHtml, /data-locked="true"/)
  assert.doesNotMatch(runningHtml, /画面预览/)
  const liveStartingHtml = emptyMarkup({ ...options, liveStarting: true })
  assert.match(liveStartingHtml, /wb-framing-paper/)
  assert.match(liveStartingHtml, /data-busy="liveStarting"/)
  assert.match(liveStartingHtml, /正在准备实时画面/)
  for (const status of ['awaiting_info', 'cancelled', 'failed']) {
    assert.doesNotMatch(emptyMarkup({ ...options, stage: stage(status) }), /画面预览|wb-framing-paper/)
  }
})

test('画面规格纯模型沿用项目与小数帧率，示例不覆盖已有手写正文', async () => {
  const { projectSpec, resizeSpec, briefFormats, specSummary, sameSpec, canStartBrief, withExample, DEFAULT_PICTURE_SPEC } =
    await server.ssrLoadModule('/src/features/workbench/model/briefFormat.ts')
  const project = { width: 1920, height: 1080, fps: 29.97, targetDurationMs: 15100 }
  const vertical = resizeSpec(projectSpec(project), briefFormats[1])
  assert.equal(specSummary(vertical), '1080 × 1920 · 29.97 fps · 15.1 秒')
  assert.equal(sameSpec(projectSpec(undefined), DEFAULT_PICTURE_SPEC), true)
  assert.equal(sameSpec(vertical, DEFAULT_PICTURE_SPEC), false)
  assert.equal(canStartBrief('   '), true)
  assert.equal(canStartBrief('做一支咖啡短片'), false)
  assert.equal(withExample('', '示例'), '示例')
  assert.equal(withExample('已有正文', '示例'), '已有正文')
})

test('只读模式拒绝带源码修改目标的快捷提交', async () => {
  const { executeWorkbenchSubmit } = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useWorkbenchSubmit.ts')
  let error = ''
  const ok = await executeWorkbenchSubmit({
    projectId: 'p', sessionDraft: { draft: { intentAction: 'query' } }, setRealModifyError: value => { error = value },
    submitRealModify: () => assert.fail('只读请求不得写入工程'),
  }, '讨论画面', { projectId: 'p' })
  assert.equal(ok, false)
  assert.match(error, /只讨论/)
})

test('首版还没有成片且舞台没切到实时画面时，制作结束仍能修复编译或运行错误', () => {
  for (const field of ['buildError', 'runtimeError']) {
    const live = { [field]: 'src/Scene.tsx:19', meta: null }
    const html = renderToStaticMarkup(visualTree({ live, viewedPreview: null, liveStage: 'film' }))
    assert.match(html, /交给 AI 修复/)
    assert.match(html, /src\/Scene.tsx:19/)
    const running = renderToStaticMarkup(visualTree({ live, creationRunning: true }))
    assert.doesNotMatch(running, /交给 AI 修复|fw-live-issue-detail/)
    assert.doesNotMatch(renderToStaticMarkup(visualTree({ live: { ...live, [field]: null } })), /交给 AI 修复/)
  }
})
