import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

let server, api, probe, turns, store, session, queue, errors, speech, support
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true },
    appType: 'custom', logLevel: 'silent',
  })
  const load = name => server.ssrLoadModule('/src/' + name + '.ts')
  api = await load('api/index')
  errors = await load('api/errors')
  probe = await load('features/harness/hooks/useHarnesses')
  turns = await load('features/chat/model/creationTurn')
  speech = await load('features/chat/model/speechSummary')
  store = await load('features/chat/services/creationTurnsStore')
  session = await load('features/chat/model/sessionErrors')
  support = await load('features/chat/services/sendSupport')
  queue = await load('features/chat/services/chatStreamCore')
})
after(async () => {
  api?.installStudioHttpApi(null)
  await server?.close()
})

const harness = { id: 'deepseek', name: 'DeepSeek', status: 'available' }
const model = { id: 'first', label: 'First model' }
const fixture = (overrides = {}, status = 'available') => {
  probe.resetHarnessProbeCache()
  api.installStudioHttpApi({
    system: { capabilities: async () => ({ agent: { status } }) },
    harnesses: { list: async () => ({ items: [harness] }), models: async () => [model], ...overrides },
  })
}
const snapshot = () => probe.getHarnessProbeSnapshot()
const modelState = (id = harness.id) => probe.modelsOf(snapshot(), id)

test('引擎清单：空错误、超时与仅演示状态都不会放行真实发送', async () => {
  for (const cause of [new Error('  '), errors.ApiError.timeout(65000)]) {
    fixture({ list: async () => { throw cause } })
    await probe.refreshHarnesses(true)
    assert.equal(snapshot().listState, 'failed')
    assert.ok(snapshot().note.trim())
    assert.equal(snapshot().timedOut, cause.code === 'timeout')
    assert.equal(probe.availabilityOf(snapshot(), harness.id).state, 'unknown')
  }
  fixture({}, 'demo')
  await probe.refreshHarnesses(true)
  assert.equal(probe.availabilityOf(snapshot(), harness.id).state, 'not_connected')
  assert.match(probe.availabilityOf(snapshot(), harness.id).note, /演示/)
})

test('模型目录：区分等待、读取失败与空清单，快目录不受慢目录阻塞', async () => {
  const slow = Promise.withResolvers()
  const seen = Promise.withResolvers()
  fixture({
    list: async () => ({ items: [harness, { ...harness, id: 'other' }, { ...harness, id: 'empty' }] }),
    models: async id => {
      if (id === 'other') { seen.resolve(); return slow.promise }
      return id === 'empty' ? [] : [model]
    },
  })
  const pending = probe.refreshHarnesses(true)
  await seen.promise
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(modelState().state, 'ready')
  assert.equal(modelState('other').state, 'loading')
  assert.equal(modelState('empty').source, 'none')
  const old = snapshot()
  slow.reject(new Error())
  await pending
  assert.equal(modelState('other').state, 'failed')
  assert.equal(old.modelStates.other, 'loading')
})

test('手动重探时旧模型晚到，不能替换新模型或下一次失败时的缓存', async () => {
  const old = Promise.withResolvers()
  const seen = Promise.withResolvers()
  let reads = 0
  fixture({ models: async () => {
    if (++reads === 1) { seen.resolve(); return old.promise }
    if (reads === 2) return [{ ...model, id: 'latest' }]
    throw new Error('')
  } })
  const pending = probe.refreshHarnesses(true)
  await seen.promise
  await probe.refreshHarnesses(true)
  old.resolve([model])
  await pending
  assert.equal(modelState().models[0].id, 'latest')
  await probe.refreshHarnesses(true)
  assert.equal(modelState().state, 'failed')
  assert.equal(modelState().models[0].id, 'latest')
})

test('取消排队发送不会中断其他视图的引擎检测', async () => {
  const gate = Promise.withResolvers()
  fixture({ list: () => gate.promise })
  const running = probe.refreshHarnesses(true)
  const first = new AbortController()
  const other = new AbortController()
  const firstWait = probe.waitForHarnessList(first.signal)
  const secondWait = probe.waitForHarnessList(other.signal)
  first.abort()
  assert.equal(await firstWait, null)
  gate.resolve({ items: [harness] })
  await running
  assert.equal((await secondWait).listState, 'ready')
})

const upload = (status, extra = {}) => ({
  kind: 'upload', id: 'voice', label: '旁白.wav',
  speech: { status, source: 'asr', text: '不应展示的转写正文', captionsPath: '/tmp/demo.captions', ...extra },
})
const example = (resources, overrides = {}) => ({
  requestId: 'round', projectId: 'isolated', sessionId: 'a', userMessageId: 'prompt',
  state: 'edited', phase: 'completed', createdAt: '2026-12-15T11:23:00Z', result: { resources }, ...overrides,
})

test('字幕摘要：只标注真实回传的上传解析，不披露正文、路径或详细错误', () => {
  assert.equal(speech.speechSummary(), null)
  assert.equal(speech.speechSummary([{ ...upload('ok'), kind: 'asset' }, null, upload('no_audio'), upload('other')]), null)
  for (const [record, pattern] of [
    [upload('ok', { sentenceCount: 9 }), /转写完成.*9 句/],
    [upload('ok', { source: 'user-srt', captionCount: 8 }), /自带字幕.*8 条/],
    [upload('no_speech'), /未检测到人声/],
    [upload('capability_unavailable', { reason: '模型正在下载' }), /仍在下载/],
    [upload('capability_unavailable', { reason: '本地模型下载失败' }), /下载失败/],
    [upload('failed', { reason: '请求超时 · /tmp/model' }), /转写超时/],
    [upload('failed', { reason: ' ' }), /转写失败/],
  ]) {
    const summary = speech.speechSummary([record])
    assert.match(summary.title, pattern)
    assert.doesNotMatch(JSON.stringify(summary), /\/tmp|不应展示/)
  }
  const mixed = speech.speechSummary([upload('ok'), upload('failed')])
  assert.equal(mixed.warning, true)
  assert.match(mixed.title, /1 项未能转写/)
})

test('字幕不会串到同名的其他会话、仍在运行或已取消的这一轮', () => {
  const ready = example([upload('ok')])
  const other = example([], { sessionId: 'b' })
  assert.equal(turns.turnsForSession([ready, other], 'b').get('prompt').speech, null)
  assert.match(turns.turnsForSession([ready, other], 'a').get('prompt').speech.title, /转写完成/)
  for (const state of ['running', 'cancelled', 'queued']) {
    assert.equal(turns.jobToTurn({ ...ready, state }).speech, null)
  }
})

test('会话、发送与停止的空异常都能落到可见文案', async () => {
  for (const fn of [session.createErrorMessage, session.listErrorMessage, session.detailErrorMessage,
    session.messagesErrorMessage, session.removeErrorMessage, support.sendErrorText]) {
    assert.ok(fn(new Error('   ')).trim())
  }
  const core = new queue.ChatStreamCore(async () => { throw new Error('') })
  const outcome = await core.stop('session')
  assert.equal(outcome.status, 'failed')
  assert.ok(outcome.error.trim())
})

test('工作台与对话同时取消：合并同一次请求，拒绝空结果，允许失败后重试', async () => {
  const running = example([], { projectId: 'cancel-merge', state: 'accepted', queued: true })
  const cancelled = { ...running, state: 'cancelled', queued: false }
  const gate = Promise.withResolvers()
  let posts = 0
  let latest = running
  const stop = () => store.cancelCreationTurn(running.projectId, running.requestId)
  api.installStudioHttpApi({ http: {
    get: async () => [latest],
    post: async () => {
      if (++posts === 1) return gate.promise
      latest = cancelled
      return cancelled
    },
  } })
  store.upsertCreationJob(running.projectId, running)
  const first = stop()
  const second = stop()
  assert.equal(posts, 1)
  gate.resolve({})
  await assert.rejects(first, /无法确认/)
  await assert.rejects(second, /无法确认/)
  await stop()
  assert.equal(posts, 2)
  assert.equal(store.creationSnapshot(running.projectId).jobs[0].state, 'cancelled')
})

test('取消确认后飞行中的旧列表和旧推送不能让排队状态复活', async () => {
  const running = example([], { projectId: 'cancel-race', state: 'accepted', queued: true })
  const cancelled = { ...running, state: 'cancelled', queued: false }
  const stale = Promise.withResolvers()
  let calls = 0
  const seen = []
  api.installStudioHttpApi({ http: {
    get: async () => ++calls === 1 ? stale.promise : [cancelled],
    post: async () => cancelled,
  } })
  const read = () => store.creationSnapshot(running.projectId).jobs[0]?.state
  const end = store.watchCreation(running.projectId, null, () => seen.push(read()))
  try {
    await store.cancelCreationTurn(running.projectId, running.requestId)
    assert.equal(read(), 'cancelled')
    stale.resolve([running])
    store.upsertCreationJob(running.projectId, running)
    await new Promise(resolve => setImmediate(resolve))
    assert.ok(calls >= 2)
    assert.deepEqual([...new Set(seen)], ['cancelled'])
    assert.equal(read(), 'cancelled')
  } finally { end() }
})
