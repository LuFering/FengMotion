/**
 * Phase 1 · Batch P1-D 回归：工作流运行预检双击互斥 + 应用工作流到项目的版本守卫。
 *
 * 全部用可控延迟（手动 resolve / reject 的 Promise）模拟慢预检与在途编辑，不依赖计时。
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const values = new Map()
const sessionValues = new Map()

globalThis.localStorage = {
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
  clear: () => values.clear(),
}
globalThis.sessionStorage = {
  getItem: (key) => sessionValues.get(key) ?? null,
  setItem: (key, value) => sessionValues.set(key, String(value)),
  removeItem: (key) => sessionValues.delete(key),
  clear: () => sessionValues.clear(),
}
globalThis.window = {
  sessionStorage: globalThis.sessionStorage,
  setTimeout: (...args) => setTimeout(...args),
  clearTimeout: (id) => clearTimeout(id),
  setInterval: (...args) => setInterval(...args),
  clearInterval: (id) => clearInterval(id),
  location: { href: 'http://localhost/' },
}

let server, editorRun, bindingMod, storeMod, demoRunMod, apiIndex

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  editorRun = await server.ssrLoadModule('/src/features/workflow/hooks/editor/useEditorRun.ts')
  bindingMod = await server.ssrLoadModule('/src/features/workflow/services/workflowProjectBinding.ts')
  storeMod = await server.ssrLoadModule('/src/features/workflow/services/workflow/store.ts')
  demoRunMod = await server.ssrLoadModule('/src/features/workflow/services/workflow/demoRun.ts')
  apiIndex = await server.ssrLoadModule('/src/api/index.ts')
})

after(async () => {
  apiIndex?.installStudioHttpApi(null)
  await server?.close()
  delete globalThis.localStorage
  delete globalThis.sessionStorage
  delete globalThis.window
})

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const flush = async (rounds = 4) => { for (let i = 0; i < rounds; i += 1) await tick() }
async function waitFor(check, label, rounds = 50) {
  for (let i = 0; i < rounds; i += 1) {
    if (check()) return
    await tick()
  }
  throw new Error(`未等到：${label}`)
}
const respond = (status, value) => new Response(value === undefined ? null : JSON.stringify(value), {
  status,
  headers: value === undefined ? undefined : { 'content-type': 'application/json' },
})

/** 注入纯 fetch 替身；calls 记录实际发出的请求。 */
function installFetch(handle) {
  const calls = []
  const config = apiIndex.resolveApiConfig({ explicit: { baseUrl: 'http://fake.test/api' }, storage: null, skipEnv: true })
  const client = apiIndex.createStudioApiClient({
    config,
    deps: {
      fetchImpl: async (url, init = {}) => {
        const method = init.method ?? 'GET'
        const path = new URL(String(url)).pathname
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
        const call = { method, path, body }
        calls.push(call)
        return handle(call)
      },
    },
  })
  apiIndex.installStudioHttpApi(client)
  return { calls, reset: () => apiIndex.installStudioHttpApi(null) }
}

const skillFixture = {
  id: 'pkg_skill_p1d', packageId: 'pkg_p1d', source: 'owner/repo', commitSha: 'abc123456789',
  name: '音乐视频制作', description: '使用来源技能制作音乐视频。', skillPath: 'skills/music/SKILL.md',
  slug: 'music', enabled: true, fileCount: 4,
}

/* ------------------------------------------------------------------ */
/* #13 运行前同步预检锁与双击去重                                        */
/* ------------------------------------------------------------------ */

test('#13 RunStartGate：同步占用挡下同帧双击，释放后可再次占用', () => {
  const gate = new editorRun.RunStartGate()
  assert.equal(gate.held, false)
  assert.equal(gate.tryAcquire(), true)
  assert.equal(gate.tryAcquire(), false, '第二次点击在同步阶段被拒')
  assert.equal(gate.held, true)
  gate.release()
  assert.equal(gate.held, false)
  assert.equal(gate.tryAcquire(), true)
  gate.release()
})

test('#13 launchGuardedRun：慢预检期间双击只触发一次预检和一次启动，运行结束后释放锁', async () => {
  const gate = new editorRun.RunStartGate()
  const precheck = deferred()
  const running = deferred()
  let precheckCalls = 0
  let startCalls = 0
  const handle = { runId: 'run-slow', done: running.promise, cancel() {} }
  const launch = () => editorRun.launchGuardedRun({
    gate,
    canStart: () => true,
    precheck: async () => { precheckCalls += 1; return precheck.promise },
    start: () => { startCalls += 1; return handle },
    onStarted: () => {},
  })
  const first = launch()
  const second = launch()
  assert.equal(precheckCalls, 1, '第二次点击被同步锁挡在预检之前')
  assert.equal(startCalls, 0)
  assert.equal(gate.held, true)
  precheck.resolve(true)
  const [firstHandle, secondHandle] = await Promise.all([first, second])
  assert.equal(firstHandle, handle)
  assert.equal(secondHandle, null, '第二次点击不会启动第二条运行')
  assert.equal(precheckCalls, 1)
  assert.equal(startCalls, 1, '只启动一次运行')
  assert.equal(gate.held, true, '运行尚未结束时保持锁定')
  running.resolve({ id: 'run-slow' })
  await flush()
  assert.equal(gate.held, false, '运行结束后释放锁')
})

test('#13 预检失败或抛错会释放锁，下一次点击可正常启动', async () => {
  const gate = new editorRun.RunStartGate()
  const errors = []
  let startCalls = 0
  const start = () => {
    startCalls += 1
    const runId = `run-${startCalls}`
    return { runId, done: Promise.resolve({ id: runId }), cancel() {} }
  }
  const failed = await editorRun.launchGuardedRun({
    gate, canStart: () => true, precheck: async () => false, start, onStarted() {},
  })
  assert.equal(failed, null)
  assert.equal(startCalls, 0)
  assert.equal(gate.held, false)

  const rejected = await editorRun.launchGuardedRun({
    gate,
    canStart: () => true,
    precheck: async () => { throw new Error('项目读取失败') },
    start,
    onStarted() {},
    onError: (error) => errors.push(error.message),
  })
  assert.equal(rejected, null)
  assert.equal(startCalls, 0)
  assert.equal(gate.held, false)
  assert.deepEqual(errors, ['项目读取失败'])

  const ok = await editorRun.launchGuardedRun({
    gate, canStart: () => true, precheck: async () => true, start, onStarted() {},
  })
  assert.equal(ok?.runId, 'run-1')
  await flush()
  assert.equal(gate.held, false)
})

test('#13 demoRun：慢项目预检期间双击只发出一次预检并只留下一条运行记录', async () => {
  const wf = storeMod.workflowService.createFromSourceSkill(skillFixture, '双击预检工作流', { projectId: 'project-slow' })
  const bindingRead = deferred()
  let bindingReads = 0
  const mock = installFetch(({ method, path }) => {
    if (path === '/api/projects/project-slow/workflow-binding' && method === 'GET') {
      bindingReads += 1
      return bindingRead.promise.then(() => respond(200, null))
    }
    if (path === '/api/skills') return respond(200, [skillFixture])
    return respond(200, {})
  })
  try {
    const callbacks = { projectId: 'project-slow', onEvent() {}, onNodeStatus() {} }
    const first = demoRunMod.startDemoRun(wf, callbacks)
    const second = demoRunMod.startDemoRun(wf, callbacks)
    assert.equal(first, second, '双击复用同一个活跃 handle')
    await waitFor(() => bindingReads > 0, '项目绑定预检发出')
    assert.equal(bindingReads, 1, '双击只发出一次预检请求')
    assert.equal(demoRunMod.activeWorkflowRun(wf.id), first, '取消始终指向活跃 handle')
    bindingRead.resolve(null)
    const [run] = await Promise.all([first.done, second.done])
    assert.equal(run.status, 'failed')
    assert.equal(storeMod.workflowService.listRuns(wf.id).length, 1, '只写入一条运行记录')
    assert.equal(bindingReads, 1)
    assert.equal(demoRunMod.activeWorkflowRun(wf.id), undefined, '运行结束后清理活跃 handle')
  } finally {
    bindingRead.resolve(null)
    mock.reset()
  }
})

/* ------------------------------------------------------------------ */
/* #15 应用工作流到项目：在途编辑/保存修订不能再被覆盖                    */
/* ------------------------------------------------------------------ */

test('#15 应用在途保存了更新修订 B：A 完成后不覆盖 B、不清 dirty，也不写入项目绑定', async () => {
  const wf = storeMod.workflowService.createFromSourceSkill(skillFixture, '原始 A', { projectId: null })
  const skillsGate = deferred()
  let bindingPuts = 0
  const mock = installFetch(({ method, path }) => {
    if (path === '/api/skills') return skillsGate.promise.then((list) => respond(200, list))
    if (path.endsWith('/integration')) return respond(200, { revision: 0, status: 'draft', executionReady: false, spec: { purpose: 'unknown' } })
    if (path.endsWith('/workflow-binding')) {
      if (method === 'PUT') bindingPuts += 1
      return respond(200, null)
    }
    return respond(200, {})
  })
  try {
    let latest = wf
    let dirty = false
    let savedCalls = 0
    const applying = bindingMod.applyWorkflowToProject(wf, 'project-stale-saved', () => {
      savedCalls += 1
      dirty = false
    }, { currentSnapshot: () => latest })
    await waitFor(() => mock.calls.some((call) => call.path === '/api/skills'), '技能查询发起')
    const b = storeMod.workflowService.saveWorkflow(wf.id, {
      name: '修订 B（已保存）',
      nodes: wf.nodes.map((node) => (node.type === 'prompt' ? { ...node, params: { ...node.params, text: 'B 的新需求' } } : node)),
      edges: wf.edges,
    })
    latest = b
    dirty = true
    skillsGate.resolve([skillFixture])
    await assert.rejects(applying, /已有更新|覆盖/)
    const current = storeMod.workflowService.getWorkflow(wf.id)
    assert.equal(current.name, '修订 B（已保存）')
    assert.equal(current.revision, b.revision)
    assert.equal(current.nodes.find((node) => node.type === 'prompt').params.text, 'B 的新需求')
    assert.equal(savedCalls, 0, 'A 作废后不得回调 onSaved 覆盖界面或清 dirty')
    assert.equal(dirty, true)
    assert.equal(bindingPuts, 0, 'A 作废后不得写入项目绑定')
  } finally {
    skillsGate.resolve([skillFixture])
    mock.reset()
  }
})

test('#15 应用在途发生未保存编辑 B：A 完成时不覆盖编辑内容、不清 dirty', async () => {
  const wf = storeMod.workflowService.createFromSourceSkill(skillFixture, '原始 A 未保存保护', { projectId: null })
  const skillsGate = deferred()
  let bindingPuts = 0
  const mock = installFetch(({ method, path }) => {
    if (path === '/api/skills') return skillsGate.promise.then((list) => respond(200, list))
    if (path.endsWith('/integration')) return respond(200, { revision: 0, status: 'draft', executionReady: false, spec: { purpose: 'unknown' } })
    if (path.endsWith('/workflow-binding')) {
      if (method === 'PUT') bindingPuts += 1
      return respond(200, null)
    }
    return respond(200, {})
  })
  try {
    let latest = wf
    let dirty = false
    let savedCalls = 0
    const applying = bindingMod.applyWorkflowToProject(wf, 'project-stale-unsaved', () => {
      savedCalls += 1
      dirty = false
    }, { currentSnapshot: () => latest })
    await waitFor(() => mock.calls.some((call) => call.path === '/api/skills'), '技能查询发起')
    latest = {
      ...wf,
      name: '修订 B（未保存）',
      nodes: wf.nodes.map((node) => (node.type === 'prompt' ? { ...node, params: { ...node.params, text: '未保存的 B 编辑' } } : node)),
    }
    dirty = true
    skillsGate.resolve([skillFixture])
    await assert.rejects(applying, /已有更新|覆盖/)
    const current = storeMod.workflowService.getWorkflow(wf.id)
    assert.equal(current.name, '原始 A 未保存保护')
    assert.equal(current.revision, wf.revision)
    assert.equal(current.nodes.find((node) => node.type === 'prompt').params.text, wf.nodes.find((node) => node.type === 'prompt').params.text)
    assert.equal(savedCalls, 0)
    assert.equal(dirty, true, '不得调用 onSaved 把 B 的未保存标记清掉')
    assert.equal(bindingPuts, 0)
    assert.equal(latest.name, '修订 B（未保存）')
  } finally {
    skillsGate.resolve([skillFixture])
    mock.reset()
  }
})

test('#15 应用失败回滚时已有未保存编辑 B：不回滚本机关联、不清 dirty，仍保留绑定读回校验', async () => {
  const wf = storeMod.workflowService.createFromSourceSkill(skillFixture, '回滚保护 A', { projectId: null })
  const putGate = deferred()
  const bindingMethods = []
  let putStarted = false
  const mock = installFetch(({ method, path }) => {
    if (path === '/api/skills') return respond(200, [skillFixture])
    if (path.endsWith('/integration')) return respond(200, { revision: 0, status: 'draft', executionReady: false, spec: { purpose: 'unknown' } })
    if (path.endsWith('/workflow-binding')) {
      bindingMethods.push(method)
      if (method === 'PUT') {
        putStarted = true
        return putGate.promise.then(() => respond(200, null))
      }
      return respond(200, null)
    }
    return respond(200, {})
  })
  try {
    let latest = wf
    let dirty = false
    let savedCalls = 0
    let savedSnapshot = null
    const applying = bindingMod.applyWorkflowToProject(wf, 'project-rollback-unsaved', (saved) => {
      savedCalls += 1
      savedSnapshot = saved
      dirty = false
    }, { currentSnapshot: () => latest })
    await waitFor(() => putStarted, '项目绑定 PUT 发出')
    assert.equal(savedCalls, 1)
    assert.equal(storeMod.workflowService.getWorkflow(wf.id).projectId, 'project-rollback-unsaved')
    latest = {
      ...wf,
      name: '回滚期间的新编辑 B',
      nodes: wf.nodes.map((node) => (node.type === 'prompt' ? { ...node, params: { ...node.params, text: 'B 未保存' } } : node)),
    }
    dirty = true
    putGate.reject(new TypeError('network down'))
    await assert.rejects(applying, (error) => error.outcome === 'not-applied' && /已有更新|覆盖|未回滚/.test(error.message))
    assert.equal(savedCalls, 1, '回滚不得再回调 onSaved 清掉 B 的 dirty')
    assert.equal(dirty, true)
    const current = storeMod.workflowService.getWorkflow(wf.id)
    assert.equal(current.projectId, 'project-rollback-unsaved', '不得把本机关联回滚覆盖到 B')
    assert.equal(current.revision, savedSnapshot.revision)
    assert.deepEqual(bindingMethods, ['GET', 'PUT', 'GET'], '仍要读回绑定结果再决定是否回滚')
  } finally {
    putGate.reject(new Error('测试清理'))
    await flush()
    mock.reset()
  }
})

test('#15 应用失败回滚时已保存更新修订 B：回滚不得覆盖 B', async () => {
  const wf = storeMod.workflowService.createFromSourceSkill(skillFixture, '回滚保护 A（已保存）', { projectId: null })
  const putGate = deferred()
  let putStarted = false
  const mock = installFetch(({ method, path }) => {
    if (path === '/api/skills') return respond(200, [skillFixture])
    if (path.endsWith('/integration')) return respond(200, { revision: 0, status: 'draft', executionReady: false, spec: { purpose: 'unknown' } })
    if (path.endsWith('/workflow-binding')) {
      if (method === 'PUT') {
        putStarted = true
        return putGate.promise.then(() => respond(200, null))
      }
      return respond(200, null)
    }
    return respond(200, {})
  })
  try {
    let savedCalls = 0
    let b = null
    const applying = bindingMod.applyWorkflowToProject(wf, 'project-rollback-saved', () => { savedCalls += 1 })
    await waitFor(() => putStarted, '项目绑定 PUT 发出')
    b = storeMod.workflowService.saveWorkflow(wf.id, {
      name: '回滚期间保存的 B',
      nodes: wf.nodes.map((node) => (node.type === 'prompt' ? { ...node, params: { ...node.params, text: 'B 已保存' } } : node)),
      edges: wf.edges,
    })
    putGate.reject(new TypeError('network down'))
    await assert.rejects(applying, (error) => error.outcome === 'not-applied' && /已有更新|覆盖|未回滚/.test(error.message))
    assert.equal(savedCalls, 1, '回滚不得再回调 onSaved')
    const current = storeMod.workflowService.getWorkflow(wf.id)
    assert.equal(current.name, '回滚期间保存的 B')
    assert.equal(current.revision, b.revision)
    assert.equal(current.nodes.find((node) => node.type === 'prompt').params.text, 'B 已保存')
  } finally {
    putGate.reject(new Error('测试清理'))
    await flush()
    mock.reset()
  }
})

test('#15 应用成功仍保留绑定响应丢失后的读回校验', async () => {
  const wf = storeMod.workflowService.createFromSourceSkill(skillFixture, '读回验证工作流', { projectId: null })
  let currentBinding = null
  const bindingMethods = []
  const mock = installFetch(({ method, path, body }) => {
    if (path === '/api/skills') return respond(200, [skillFixture])
    if (path.endsWith('/integration')) return respond(200, { revision: 0, status: 'draft', executionReady: false, spec: { purpose: 'unknown' } })
    if (path.endsWith('/workflow-binding')) {
      bindingMethods.push(method)
      if (method === 'GET') return respond(200, currentBinding)
      if (method === 'PUT') {
        currentBinding = {
          workflowId: body.workflowId, workflowName: body.workflowName, skillId: body.skillId,
          name: skillFixture.name, source: skillFixture.source, commitSha: skillFixture.commitSha,
          skillPath: skillFixture.skillPath, packageId: skillFixture.packageId,
          boundAt: '2026-12-20T00:00:00Z', available: true,
        }
        throw new TypeError('response disconnected after commit')
      }
    }
    return respond(200, {})
  })
  try {
    let savedCalls = 0
    let saved = null
    const result = await bindingMod.applyWorkflowToProject(wf, 'project-readback', (next) => {
      savedCalls += 1
      saved = next
    })
    assert.equal(result.binding.workflowId, wf.id)
    assert.equal(result.binding.skillId, skillFixture.id)
    assert.equal(savedCalls, 1)
    assert.equal(saved.projectId, 'project-readback')
    assert.equal(storeMod.workflowService.getWorkflow(wf.id).projectId, 'project-readback')
    assert.deepEqual(bindingMethods, ['GET', 'PUT', 'GET'])
  } finally {
    mock.reset()
  }
})

test('保存需求期间停止，返回初始化结果后不得提交制作', async () => {
  const wf = storeMod.workflowService.createFromPath('prompt-first', 'general', '取消提交', { projectId: 'cancel-test', seedPrompt: '测试需求' })
  const selection = await server.ssrLoadModule('/src/features/harness/hooks/useHarnessSelection.ts')
  selection.setHarnessSelection({ harness: 'codex', model: 'm-1' })
  const init = deferred()
  const mock = installFetch(({ path }) => {
    if (path === '/api/harnesses') return respond(200, { items: [
      { id: 'codex', name: 'Codex', kind: 'sdk', status: 'available', capabilities: { cancel: 'graceful' } },
    ] })
    if (path.startsWith('/api/harnesses/codex/')) return respond(200, { items: [{ id: 'm-1', label: 'M-1', default: true }] })
    if (path.endsWith('/workflow/init')) return init.promise
    return respond(200, {})
  })
  try {
    const handle = demoRunMod.startDemoRun(wf, { projectId: 'cancel-test', onEvent() {}, onNodeStatus() {} })
    await waitFor(() => mock.calls.some(call => call.path.endsWith('/workflow/init')), '保存需求', 1000)
    handle.cancel()
    init.resolve(respond(200, { result: 'INITIALIZED' }))
    const run = await handle.done
    assert.equal(run.status, 'cancelled')
    assert.equal(mock.calls.filter(call => call.path.includes('/creation-jobs')).length, 0)
    assert.deepEqual(run.nodeRequestIds, {})
  } finally {
    init.resolve(respond(200, {}))
    mock.reset()
    values.delete('fengmotion:engine-selection')
    selection.resetHarnessSelectionForTests()
  }
})

test('制作终态优先于阶段，明确取消不会显示成失败或仍在渲染', () => {
  const progress = demoRunMod.workflowCreationProgress
  assert.equal(progress({ state: 'cancelled', phase: 'failed' }), '制作已停止')
  assert.equal(progress({ state: 'failed', phase: 'rendering' }), '制作失败')
  assert.equal(progress({ state: 'rendered', phase: 'rendering' }), '渲染完成')
  assert.equal(progress({ state: 'running', phase: 'rendering' }), '正在渲染视频')
})

for (const stage of ['保存请求编号', '等待制作回执', '取消被拒绝']) {
  test(stage + '时停止，按原请求的实际终态收尾', async () => {
    const projectId = 'stop-under-test'
    const wf = storeMod.workflowService.createFromPath('prompt-first', 'general', stage, { projectId, seedPrompt: '测试需求' })
    const selection = await server.ssrLoadModule('/src/features/harness/hooks/useHarnessSelection.ts')
    selection.setHarnessSelection({ harness: 'codex', model: 'm-1' })
    const response = deferred()
    let handle, requestId
    const originalWrite = localStorage.setItem
    const mock = installFetch(({ path, body }) => {
      if (path === '/api/harnesses') return respond(200, { items: [
        { id: 'codex', name: 'Codex', kind: 'sdk', status: 'available', capabilities: { cancel: 'graceful' } },
      ] })
      if (path.startsWith('/api/harnesses/codex/')) return respond(200, { items: [{ id: 'm-1', default: true }] })
      if (path.endsWith('/workflow/init')) return respond(200, { result: 'INITIALIZED' })
      if (path.endsWith('/creation-jobs')) {
        requestId = body.requestId
        return response.promise
      }
      if (path.endsWith('/cancel')) return stage === '取消被拒绝' ? respond(409, {}) : respond(200, { projectId, requestId, state: 'cancelled' })
      if (path.endsWith('/creation-jobs/' + requestId)) return respond(200, stage === '取消被拒绝'
        ? { projectId, requestId, state: 'rendered', result: { state: 'rendered', version: 2, artifactPath: 'renders/final.mp4' } }
        : { projectId, requestId, state: 'cancelled' })
      return respond(200, {})
    })
    try {
      let stopped = false
      localStorage.setItem = (key, value) => {
        originalWrite(key, value)
        if (!stopped && stage === '保存请求编号' && value.includes('"nodeRequestIds"') &&
          JSON.parse(value).some(run => run.id === handle?.runId && Object.keys(run.nodeRequestIds).length)) {
          stopped = true
          handle.cancel()
        }
      }
      handle = demoRunMod.startDemoRun(wf, { projectId, onEvent() {}, onNodeStatus() {} })
      if (stage !== '保存请求编号') {
        await waitFor(() => requestId, '制作提交', 1000)
        handle.cancel()
        handle.cancel()
        await waitFor(() => mock.calls.some(c => c.path.endsWith('/cancel')), '取消请求', 1000)
        response.resolve(respond(202, { projectId, requestId, state: 'running', phase: 'creating' }))
      }
      const run = await handle.done
      const jobs = mock.calls.filter(c => c.path.includes('/creation-jobs'))
      if (stage === '保存请求编号') {
        assert.ok(stopped)
        assert.equal(jobs.length, 0)
      } else {
        assert.deepEqual(jobs.map(c => c.path.split('/creation-jobs')[1]), ['', '/' + requestId + '/cancel', '/' + requestId])
      }
      assert.equal(run.status, stage === '取消被拒绝' ? 'awaiting_info' : 'cancelled')
      assert.equal(run.artifacts.length, stage === '取消被拒绝' ? 1 : 0)
    } finally {
      response.resolve(respond(200, {}))
      localStorage.setItem = originalWrite
      selection.resetHarnessSelectionForTests()
      mock.reset()
    }
  })
}
