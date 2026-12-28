import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

let server, unsubscribe, api, workflow, diagnostics, batches, reference, skills
const events = []
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true },
    appType: 'custom', logLevel: 'silent',
  })
  const load = file => server.ssrLoadModule('/src/' + file + '.ts')
  unsubscribe = (await load('shared/lib/islandSignals')).observeSignals(item => events.push(item))
  api = await load('api/index')
  workflow = await load('features/workflow/services/workflowSignals')
  diagnostics = await load('features/chat/services/runtimeSignals')
  batches = await load('features/assets/services/uploadProgress')
  reference = await load('features/reference/services/referenceApiService')
  skills = await load('features/workflow/components/import/skillSignals')
})
beforeEach(() => { events.length = 0 })
after(async () => {
  unsubscribe?.()
  api?.installStudioHttpApi(null)
  await server?.close()
})

test('代理只跟踪真实渲染，忽略缓存命中，按项目隔离与撤销', async () => {
  const config = api.resolveApiConfig({ explicit: { baseUrl: 'http://fake.test/api' }, storage: null, skipEnv: true })
  const payload = { projectId: 'p', sourceHash: 'v1', state: 'ready', videoPath: '/preview.mp4' }
  const { http } = api.createStudioApiClient({ config, deps: { fetchImpl: async () => Response.json(payload) } })
  const endpoint = '/projects/p/preview-render'
  await http.get(endpoint)
  payload.state = 'rendering'
  await http.get('/projects/other/preview-render')
  assert.equal(events.length, 0)
  const first = new AbortController()
  await http.post(endpoint, {}, { signal: first.signal })
  assert.equal(events[0].progress, undefined)
  payload.progressPercent = 32
  await http.get(endpoint, { signal: first.signal })
  assert.equal(events[1].progress, .32)
  first.abort()
  assert.equal(events.at(-1).status, 'cancelled')
  const next = new AbortController()
  await http.get(endpoint, { signal: next.signal })
  payload.state = 'ready'
  await http.get(endpoint, { signal: next.signal })
  next.abort()
  assert.equal(events.at(-1).status, 'done')
  assert.equal(events.at(-1).progress, 1)
})

test('工作流去重、接回和终态都取自同一份真实步骤，首次读取不重放历史', () => {
  const sample = { projectId: 'p', workflowId: 'wf', integrationRevision: 3, skillId: 's', revision: 1,
    steps: [{ id: 'a', status: 'completed' }, { id: 'b', status: 'pending' }] }
  workflow.reportWorkflow(sample)
  assert.equal(events.length, 0)
  sample.steps[1].status = 'running'
  sample.steps[1].requestId = 'r'
  workflow.reportWorkflow({ ...sample, revision: 2, activeRequestId: 'r' })
  workflow.reportWorkflow({ ...sample, revision: 2 })
  assert.equal(events.length, 1)
  assert.equal(events[0].progress, .5)
  assert.match(events[0].stage, /第 2\/2 步/)
  assert.equal(events[0].requestId, 'r')
  sample.steps[1].status = 'needs_input'
  workflow.reportWorkflow({ ...sample, revision: 3 })
  assert.equal(events.at(-1).status, 'waiting')
  sample.steps[1].status = 'completed'
  workflow.reportWorkflow({ ...sample, revision: 4 })
  assert.equal(events.at(-1).status, 'done')
  sample.steps[1].status = 'running'
  workflow.reportWorkflow({ ...sample, revision: 2, activeRequestId: 'r' })
  assert.equal(events.at(-1).status, 'done')
  assert.equal(new Set(events.map(item => item.id)).size, 1)
})

test('诊断不泄露原始错误，仅显示已知状态和明确的重试次数', () => {
  assert.equal(diagnostics.runtimeStage('retry', 'HTTP 502 自动重试（第 2/4 次）private'), '上游 502 · 正在重试 2/4')
  assert.equal(diagnostics.runtimeStage('retry', 'private'), '正在重试')
  assert.equal(diagnostics.runtimeStage('compaction', '正在自动压缩整理上下文'), '正在整理上下文')
  assert.equal(diagnostics.runtimeStage('compaction', '上下文已自动压缩整理'), '上下文已整理')
  assert.equal(diagnostics.runtimeStage('selection', 'private'), null)
})

test('只报实际转写回执，去掉文件名、用户字幕并按任务去重', () => {
  const item = { kind: 'upload', label: 'private', speech: { source: 'user-srt', status: 'ok' } }
  diagnostics.publishSpeechReceipt('p', 'req', [item])
  assert.equal(events.length, 0)
  item.speech = { source: 'asr', status: 'ok', sentenceCount: 3 }
  diagnostics.publishSpeechReceipt('p', 'req', [item])
  diagnostics.publishSpeechReceipt('p', 'req', [item])
  assert.equal(events.length, 1)
  assert.equal(events[0].stage, '本地转写完成 · 3 句')
  assert.doesNotMatch(JSON.stringify(events), /private/)
})

test('素材批量导入按文件计数，部分失败保留同一批次和项目', () => {
  const report = batches.reportUploadBatch(3, 'assets', 'p')
  report('done')
  report('cancelled')
  report('failed')
  assert.deepEqual(events.map(item => item.progress), [0, 1/3, 2/3, 1])
  assert.equal(new Set(events.map(item => item.id)).size, 1)
  assert.equal(events.at(-1).status, 'failed')
  assert.equal(events.at(-1).projectId, 'p')
  assert.match(events.at(-1).stage, /1 个失败 · 1 个取消/)
})

test('参考片分析等待流终态，受理本身不是完成', async () => {
  let finish
  const finished = new Promise(resolve => { finish = resolve })
  api.installStudioHttpApi({ library: { reference: { analyzeVideo: async () => ({
    task: { id: 't', kind: 'analyze', status: 'queued' },
  }) } }, tasks: { stream: () => ({ finished }) } })
  await reference.analyzeVideo('video')
  assert.equal(events.at(-1).status, 'running')
  finish('failed')
  await finished
  assert.equal(events.at(-1).status, 'failed')
  assert.equal(events.at(-1).destination, 'reference')
})

test('技能面板取消不误报映射失败', () => {
  const session = skills.skillSignal()
  session.send('running', '正在解读技能')
  session.fail(api.ApiError.aborted(), '失败')
  assert.equal(events[0].id, events[1].id)
  assert.equal(events[1].status, 'cancelled')
  assert.equal(events[1].destination, 'methods')
})

test('回复流只在即将真实重连时报告 HTTP 状态、尝试次数和预算', async () => {
  const { openChatSessionStream } = await server.ssrLoadModule('/src/api/streams/chatStream.ts')
  const controller = new AbortController()
  const http = {
    config: { streamReconnectLimit: 3 },
    openEventStream: async () => { throw new api.ApiError({ code: 'network_error', httpStatus: 502, message: 'private' }) },
  }
  const seen = []
  const handle = openChatSessionStream(http, 'session', {
    onReconnect(...args) { seen.push(args); controller.abort() },
  }, { signal: controller.signal })
  await handle.finished
  assert.deepEqual(seen, [[1, 3, 502]])
})
