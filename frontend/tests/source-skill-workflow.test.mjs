// 技能步骤画布：不同步骤数/内容、零 run 的选择与拖动、无审看接口、重复点击与丢回执保留 requestId、
// 运行中刷新只 GET、前置未完成禁跳、项目切换旧响应隔离、长标题与窄窗、布局保存不重建执行顺序。
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const src = (path) => readFileSync(`${root}/src/${path}`, 'utf8')

let server
let model, requests, inputs, graph, apiModule, apiIndex, presentation
const values = new Map()
const sessionValues = new Map()

globalThis.localStorage = {
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
}
globalThis.sessionStorage = { getItem: key => sessionValues.get(key) ?? null, setItem: (key,value) => sessionValues.set(key,String(value)), removeItem:key=>sessionValues.delete(key) }
globalThis.window = {
  sessionStorage: {
    getItem: (key) => sessionValues.get(key) ?? null,
    setItem: (key, value) => sessionValues.set(key, String(value)),
    removeItem: (key) => sessionValues.delete(key),
  },
}

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  model = await server.ssrLoadModule('/src/features/workflow/model/sourceSkillWorkflow.ts')
  requests = await server.ssrLoadModule('/src/features/workflow/model/sourceSkillRequests.ts')
  inputs = await server.ssrLoadModule('/src/features/workflow/model/sourceSkillInputs.ts')
  graph = await server.ssrLoadModule('/src/features/workflow/model/sourceSkillGraph.ts')
  presentation = await server.ssrLoadModule('/src/features/workflow/model/sourceStepPresentation.ts')
  apiModule = await server.ssrLoadModule('/src/api/skillWorkflow.ts')
  apiIndex = await server.ssrLoadModule('/src/api/index.ts')
})

after(async () => {
  await server?.close()
  delete globalThis.localStorage
  delete globalThis.window
  delete globalThis.sessionStorage
})

const step = (id, extra = {}) => ({ id, title: `步骤 ${id}`, instruction: `做法 ${id}`, sourceRef: `SKILL.md#${id}`, checkpoint: false, outputs: [], ...extra })

test('卡片文案保留出处，产物只按声明或真实文件区分，不生成假预览',()=>{
  assert.equal(presentation.sourceStepTitle('站2 导演表（确认后制作）'),'导演表')
  assert.equal(presentation.sourceStepTitle('Plain title'),'Plain title')
  assert.equal(presentation.sourceOutputLabel('song-analysis.json'),'音乐分析')
  assert.equal(presentation.sourceOutputLabel('custom.data'),'custom.data')
  assert.equal(presentation.sourceOutputLabel('plan.json 的 scope 与工程规格'),'工程范围与规格')
  assert.equal(presentation.sourceOutputLabel('evidence/audio-selection.json 的 music 项'),'配乐选材记录')
  assert.equal(presentation.sourceOutputLabel('evidence/audio-selection.json 的 sfx[] 许可与来源'),'音效素材许可与来源')
  assert.equal(presentation.sourceOutputLabel('plan.json 的 audio.music/audio.cues/beatGrid'),'配乐与节拍对位表')
  assert.doesNotMatch(presentation.sourceOutputLabel('foo.json 的 测试产物'),/^的\s/)
  assert.equal(presentation.sourceStepOutputKind({outputs:['character-sheet.png'],artifacts:[]}), 'image')
  assert.equal(presentation.sourceStepOutputKind({outputs:['未知产物'],artifacts:[]}), 'document')
})

test('端口掩码只开放实际被连线使用的端口，消灭孤立端口点',()=>{
  assert.deepEqual(graph.sourceStepPorts(0, 6, 3), { in: false, top: false, out: true, bottom: false })
  assert.deepEqual(graph.sourceStepPorts(1, 6, 3), { in: true, top: false, out: true, bottom: false })
  assert.deepEqual(graph.sourceStepPorts(2, 6, 3), { in: true, top: false, out: false, bottom: true })
  assert.deepEqual(graph.sourceStepPorts(3, 6, 3), { in: false, top: true, out: true, bottom: false })
  assert.deepEqual(graph.sourceStepPorts(5, 6, 3), { in: true, top: false, out: false, bottom: false })
})

function state(steps, extra = {}) {
  return {
    projectId: 'p1', workflowId: 'wf1', skillId: 's1', integrationRevision: 3, revision: 4,
    activeRequestId: null, canRender: false,
    steps: steps.map((s) => ({ title: s.title, instruction: s.instruction, sourceRef: s.sourceRef, checkpoint: s.checkpoint, outputs: s.outputs, status: 'pending', requestId: null, artifacts: [], message: null, ...s })),
    ...extra,
  }
}

test('步骤数取自固定接入说明：10 / 11 / 15 步不会被合成四节点', () => {
  for (const count of [10, 11, 15]) {
    const steps = Array.from({ length: count }, (_, i) => step(`s${i + 1}`))
    const view = model.buildSourceStepView({ steps, state: null })
    assert.equal(view.steps.length, count)
    assert.deepEqual(view.steps.map((s) => s.index), [...Array(count).keys()])
    assert.ok(view.steps.every((s) => s.status === 'not_started'), '没有后端记录时是尚未开始，不是完成')
    assert.equal(view.completedCount, 0)
    assert.ok(view.steps.every((s) => s.title && s.instruction && s.sourceRef), '标题/做法/出处来自接入说明正文')
  }
})

test('后端步骤按 stepId 对齐；旧版本记录不当成完成；多余后端步骤不额外长卡', () => {
  const steps = [step('a'), step('b'), step('c')]
  const partial = state([{ id: 'a', status: 'completed', requestId: 'r-a' }, { id: 'b', status: 'running', requestId: 'r-b' }])
  const view = model.buildSourceStepView({ steps, state: partial })
  assert.deepEqual(view.steps.map((s) => s.status), ['completed', 'running', 'not_started'])
  assert.equal(view.runningStepId, 'b')
  assert.equal(view.completedCount, 1)

  const legacy = state([{ id: 'a', status: 'completed', requestId: 'r' }], { integrationRevision: 2 })
  const mismatch = model.buildSourceStepView({ steps, state: legacy, expectedIntegrationRevision: 3 })
  assert.equal(mismatch.connected, false)
  assert.equal(mismatch.reason, 'error')
  assert.match(mismatch.error, /v2/)
  assert.ok(mismatch.steps.every((s) => s.status === 'not_started'), '接入说明版本对不上时，不沿用旧记录的「完成」')
})

test('顺序与动作：前置未完成禁跳；首步开始、needs_input 继续、失败重试、确认、完成重做', () => {
  const steps = [step('a'), step('b', { checkpoint: true }), step('c')]
  const views = (statuses, running = null) => {
    const view = model.buildSourceStepView({ steps, state: state(statuses.map((s, i) => ({ id: steps[i].id, status: s, requestId: null }))) })
    return { ...view, runningStepId: running }
  }
  const fresh = views(['pending', 'pending', 'pending'])
  assert.deepEqual(model.sourceStepAction(fresh.steps[0], fresh).kind, 'start')
  assert.deepEqual(model.sourceStepAction(fresh.steps[1], fresh).kind, 'wait')
  assert.match(model.sourceStepAction(fresh.steps[1], fresh).reason, /前一步还没完成/)

  const afterFirst = views(['needs_input', 'pending', 'pending'])
  assert.equal(model.sourceStepAction(afterFirst.steps[0], afterFirst).kind, 'continue')

  const running = views(['running', 'pending', 'pending'], 'a')
  assert.equal(model.sourceStepAction(running.steps[1], running).kind, 'wait')
  assert.equal(model.sourceStepAction(running.steps[0], running).kind, 'wait')

  const ready = views(['completed', 'completed', 'pending'])
  assert.equal(model.sourceStepAction(ready.steps[2], ready).kind, 'start')

  const failed = views(['completed', 'failed', 'pending'])
  assert.equal(model.sourceStepAction(failed.steps[1], failed).kind, 'retry')
  const cancelled = views(['completed', 'cancelled', 'pending'])
  assert.equal(model.sourceStepAction(cancelled.steps[1], cancelled).kind, 'retry')

  const done = views(['completed', 'completed', 'completed'])
  const rerun = model.sourceStepAction(done.steps[0], done)
  assert.equal(rerun.kind, 'rerun')
  assert.equal(rerun.invalidatesFollowing, 2, '重做首步要让后面两步失效，界面必须明说')
  assert.equal(model.sourceStepAction(done.steps[2], done).invalidatesFollowing, 0)

  const untouched = views(['completed', 'pending', 'pending'])
  assert.equal(model.sourceStepAction(untouched.steps[0], untouched).invalidatesFollowing, 0, '后端不清未开始的 pending 步骤')
  assert.deepEqual(model.rerunImpactSteps(untouched, 0), [])
  const withArtifacts = model.buildSourceStepView({
    steps,
    state: state([
      { id: 'a', status: 'completed', artifacts: [{ path: 'out/a.png', sha256: 'a', sizeBytes: 1 }] },
      { id: 'b', status: 'completed', artifacts: [{ path: 'out/b.png', sha256: 'b', sizeBytes: 2 }] },
      { id: 'c', status: 'pending' },
    ]),
  })
  const impact = model.rerunImpactSteps(withArtifacts, 0)
  assert.equal(impact.length, 1)
  assert.equal(impact[0].id, 'b')
  assert.deepEqual(impact[0].artifacts, ['out/b.png'])
})

test('当前步骤 = 第一个没完成的步骤；全完成时为 null', () => {
  const steps = [step('a'), step('b')]
  const view = model.buildSourceStepView({ steps, state: state([{ id: 'a', status: 'completed' }, { id: 'b', status: 'pending' }]) })
  assert.equal(model.currentStepIndex(view.steps), 1)
  const done = model.buildSourceStepView({ steps, state: state([{ id: 'a', status: 'completed' }, { id: 'b', status: 'completed' }]) })
  assert.equal(model.currentStepIndex(done.steps), null)
})

test('布局：按行折行、位置优先取已保存值；连线只有原顺序，且不可删不可重连', () => {
  const steps = Array.from({ length: 12 }, (_, i) => model.buildSourceStepView({ steps: [step(`s${i}`)], state: null }).steps[0])
  assert.equal(graph.columnsForWidth(1440), 3)
  assert.equal(graph.columnsForWidth(900), 3)
  assert.equal(graph.columnsForWidth(600), 1)
  const nodes = graph.layoutSourceSteps(steps, { s7: { x: 40, y: 900 } }, 5)
  assert.equal(nodes.length, 12)
  assert.deepEqual(nodes[7].position, { x: 40, y: 900 }, '拖过的位置优先')
  assert.deepEqual(nodes[0].position, { x: 0, y: 0 })
  assert.deepEqual(nodes[5].position, { x: 4 * graph.SOURCE_STEP_COL_GAP, y: graph.SOURCE_STEP_ROW_GAP }, '下一行反向衔接，跨行只走相邻列')
  assert.equal(nodes[0].id, 'skill-step:s0')
  assert.equal(nodes[0].type, 'skill-step')
  assert.equal(nodes[0].connectable, false)
  assert.equal(nodes[0].deletable, false)

  const edges = graph.orderedSourceEdges(steps)
  assert.equal(edges.length, 11)
  assert.ok(edges.every((e) => e.deletable === false && e.selectable === false))
  for (const edge of edges) assert.ok(graph.isOrderedSourceEdge(edge, steps), `只允许原顺序边：${edge.id}`)
  assert.equal(graph.isOrderedSourceEdge({ source: 'skill-step:s0', target: 'skill-step:s3' }, steps), false)
  const turns = graph.orderedSourceEdges(steps, 3)
  assert.equal(turns[2].sourceHandle, 'bottom')
  assert.equal(turns[2].targetHandle, 'top')
  assert.equal(turns[1].sourceHandle, 'out')
})

test('画布源文件：只能拖动、不连线、不删除、不进删除快捷键、不自动 run', () => {
  const code = src('features/workflow/components/SourceSkillWorkflowEditor.tsx')
  assert.match(code, /nodesConnectable=\{false\}/)
  assert.match(code, /deleteKeyCode=\{null\}/)
  assert.match(code, /onNodeDragStop=/)
  assert.match(code, /nodesDraggable/)
  assert.doesNotMatch(code, /onConnect=/)
  assert.doesNotMatch(code, /\.run\(/, '组件自身不直接发 run，动作统一在 hook 里')
  assert.match(code, /sourceStepPositions: next/, '拖动后保存位置')
  assert.match(code, /nodes: latest\.nodes,\s*edges: latest\.edges/, '保存必须带原 nodes/edges')
  assert.doesNotMatch(code, /setEdges\(\)\s*\{[^}]*\{\s*id:\s*`skill-order/, '没有新增自由连线入口')
  assert.match(code, /canRender && view\.runningStepId === null[\s\S]*去工作台出片/, 'canRender 才出「去工作台出片」')
  assert.match(code, /onClick=\{\(\) => onOpenWorkbench\(projectId\)\}/, '去工作台只导航')
  assert.match(code, /WorkflowProjectApplication/, '未绑定项目时也能从这里应用')
})

test('状态机：进入与刷新只 GET；运行中轮询；取消等服务确认', () => {
  const code = src('features/workflow/hooks/useSourceSkillWorkflow.ts')
  const effect = code.slice(code.indexOf('/* 进入 / 切项目'), code.indexOf('/* 运行中轮询'))
  assert.match(effect, /void read\(\)/)
  assert.match(code, /const read = useCallback[\s\S]*?return readClient\(\)\.get\(projectId\)/)
  assert.doesNotMatch(effect, /\.(run|confirm)\(/, '进入 / 刷新不能发 run')
  const poll = code.slice(code.indexOf('/* 运行中轮询'), code.indexOf('const reconcile = useCallback'))
  assert.ok(!poll.includes('useCallback'), '切段应止于轮询 effect')
  assert.match(poll, /readClient\(\)\.get\(projectId\)/)
  assert.doesNotMatch(poll, /\.(run|confirm)\(/)
  assert.match(code, /shareInFlight\(record\.requestId/)
  assert.match(code, /isDefiniteRejection/)
  assert.match(code, /reconcile\(\(value\) => value\.steps\.some/, '丢回执按原身份接回')
  const cancel = code.slice(code.indexOf('const cancelRunning'), code.indexOf('const addReferences'))
  assert.match(cancel, /cancelCreationJob\(projectId, requestId\)/)
  assert.match(cancel, /STOPPED\.includes/, '等服务确认后才说已停止')
  assert.match(code, /httpStatus === 409/, '409明确提示刷新')
  const act = code.slice(code.indexOf('const act = useCallback'), code.indexOf('/** 取消'))
  assert.doesNotMatch(act.slice(0, act.indexOf('try {')), /setDraftState\(''\)/, '提交前不清用户意见')
})

test('身份：同一意图复用同一 requestId；不同步骤/项目各自独立；只记 UUID；切项目保留隔离身份', () => {
  requests.__resetSourceRequests()
  const scope = { projectId: 'p1', workflowId: 'wf1', skillId: 'skill1', integrationRevision: 3, stepId: 's1', action: 'run', instruction: '做一支竖屏短片' }
  assert.equal(requests.readSourceRequest(scope), null)
  const first = requests.newRequestId()
  requests.writeSourceRequest({ requestId: first, ...scope, expectedRevision:4,engine:{harness:'codex',model:'m'},createdAt: new Date().toISOString() })
  assert.equal(requests.readSourceRequest(scope).requestId, first, '重复点击读到同一身份')
  const other = requests.readSourceRequest({ ...scope, stepId: 's2' })
  assert.equal(other, null, '不同步骤不复用身份')
  assert.equal(requests.readSourceRequest({ ...scope, skillId: 'skill2' }), null, '不同技能不复用身份')
  assert.equal(requests.readSourceRequest({ ...scope, workflowId: 'wf2' }), null, '不同定义不复用身份')
  assert.equal(requests.readSourceRequest({ ...scope, integrationRevision: 4 }), null, '不同接入修订不复用身份')
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  assert.match(first, uuid)
  requests.discardSourceRequest(scope)
  assert.equal(requests.readSourceRequest(scope), null)
  requests.writeSourceRequest({ requestId:first,...scope,expectedRevision:4,engine:{harness:'codex',model:'m'},createdAt:'now' })
  assert.equal(requests.readSourceRequest({...scope,projectId:'p2'}),null)
  assert.equal(requests.readSourceRequest(scope).requestId,first,'切项目只隔离，不能丢未确认身份')
})

test('草稿与附件键按项目/定义/技能/接入修订/步骤隔离；刷新可恢复且互不覆盖', () => {
  const base = { projectId: 'p1', workflowId: 'wf1', skillId: 'skill1', integrationRevision: 2, stepId: 's1' }
  const draftKey = inputs.sourceDraftStorageKey(base)
  const refsKey = inputs.sourceReferencesStorageKey(base)
  assert.equal(draftKey, 'fengmotion:source-skill-draft:p1:wf1:skill1:2:s1')
  assert.equal(refsKey, 'fengmotion:source-skill-references:p1:wf1:skill1:2:s1')
  const variants = [
    { ...base, projectId: 'p2' },
    { ...base, workflowId: 'wf2' },
    { ...base, skillId: 'skill2' },
    { ...base, integrationRevision: 3 },
    { ...base, stepId: 's2' },
  ]
  for (const variant of variants) {
    assert.notEqual(inputs.sourceDraftStorageKey(variant), draftKey)
    assert.notEqual(inputs.sourceReferencesStorageKey(variant), refsKey)
  }
  const ref = { id: 'upload:f1', role: 'context', kind: 'upload', fileId: 'f1', name: 'a.mp3', purpose: 'audio', label: 'a.mp3' }
  inputs.writeSourceDraft(draftKey, '第一步未发送要求')
  inputs.writeSourceReferences(refsKey, [ref])
  inputs.writeSourceDraft(inputs.sourceDraftStorageKey({ ...base, stepId: 's2' }), '第二步要求')
  assert.equal(inputs.readSourceDraft(draftKey), '第一步未发送要求', '读回本步骤草稿')
  assert.deepEqual(inputs.readSourceReferences(refsKey), [ref], '读回本步骤附件')
  assert.equal(inputs.readSourceDraft(inputs.sourceDraftStorageKey({ ...base, stepId: 's2' })), '第二步要求')
  assert.equal(inputs.readSourceReferences(inputs.sourceReferencesStorageKey({ ...base, skillId: 'skill2' })).length, 0)
  inputs.writeSourceDraft(draftKey, '')
  assert.equal(inputs.readSourceDraft(draftKey), '')
  assert.equal(sessionValues.has(draftKey), false, '清空草稿时移除键')
})

test('身份共享在途请求：连点不会产生第二个 UUID / 第二次调用', async () => {
  requests.__resetSourceRequests()
  let calls = 0
  const run = () => new Promise((resolve) => setTimeout(() => { calls += 1; resolve('ok') }, 10))
  const [a, b] = await Promise.all([requests.shareInFlight('rid-1', run), requests.shareInFlight('rid-1', run)])
  assert.equal(a, 'ok')
  assert.equal(b, 'ok')
  assert.equal(calls, 1)
  assert.equal(requests.hasInFlight('rid-1'), false, '结束后释放，允许明确重试')
})

test('确定性拒绝才丢身份；超时/断网/5xx 保留以便接回', () => {
  assert.equal(requests.isDefiniteRejection({ httpStatus: 409 }), true)
  assert.equal(requests.isDefiniteRejection({ httpStatus: 422 }), true)
  assert.equal(requests.isDefiniteRejection({ httpStatus: 503 }), false)
  assert.equal(requests.isDefiniteRejection(new TypeError('Failed to fetch')), false)
  assert.equal(requests.isDefiniteRejection(new Error('Request timed out after 10 seconds')), false)
})

test('API 契约：GET/run/skip 路径与字段名；run 带 harness 选择与幂等键', async () => {
  const calls = []
  const http = {
    get: (path, options) => { calls.push({ method: 'GET', path, options }); return Promise.resolve({}) },
    post: (path, body, options) => { calls.push({ method: 'POST', path, body, options }); return Promise.resolve({}) },
  }
  const client = apiModule.createSkillWorkflowResource(http)
  await client.get('p 1')
  assert.equal(calls[0].path, '/projects/p%201/skill-workflow')
  const requestId = requests.newRequestId()
  await client.run('p1', { requestId, expectedRevision: 4, integrationRevision: 3, stepId: 's1', instruction: 'hi', harness: 'codex', model: 'm', reasoningEffort: 'high' })
  assert.equal(calls[1].path, '/projects/p1/skill-workflow/run')
  assert.deepEqual(calls[1].body, { requestId, expectedRevision: 4, integrationRevision: 3, stepId: 's1', instruction: 'hi', harness: 'codex', model: 'm', reasoningEffort: 'high' })
  assert.equal(calls[1].options.idempotencyKey, requestId, '幂等键就是 requestId')
  for (const key of ['confirm', 'activate', 'candidate']) assert.equal(key in client, false)
  const sumClient = apiModule.createSkillWorkflowResource({
    get: async (path, options) => { calls.push({ method: 'GET', path, options }); return { items: [] } },
    post: async (path, body, options) => { calls.push({ method: 'POST', path, body, options }); return {} },
    url: () => '',
  })
  await sumClient.summaries(['p1', 'p2', 'p1'])
  assert.equal(calls[2].path, '/skill-workflows/summaries')
  assert.equal(calls[2].options.query.projectIds, 'p1,p2')
  const skipRid = requests.newRequestId()
  await sumClient.skip('p1', { requestId: skipRid, expectedRevision: 5, integrationRevision: 3, stepId: 's3', reason: '无参考视频' })
  assert.equal(calls[3].path, '/projects/p1/skill-workflow/skip')
  assert.equal(calls[3].options.idempotencyKey, skipRid)
  assert.deepEqual(calls[3].body, { requestId: skipRid, expectedRevision: 5, integrationRevision: 3, stepId: 's3', reason: '无参考视频' })
  const refRid = requests.newRequestId()
  const ref = { id: 'upload:f1', role: 'context', kind: 'upload', fileId: 'f1', name: 'song.mp3', purpose: 'audio', label: 'song.mp3 · 音频' }
  await sumClient.run('p1', { requestId: refRid, expectedRevision: 5, integrationRevision: 3, stepId: 's1', instruction: '开始', references: [ref] })
  assert.equal(calls[4].path, '/projects/p1/skill-workflow/run')
  assert.deepEqual(calls[4].body.references, [ref])
  assert.equal(typeof apiIndex.studioHttpApi, 'function')
})

test('可选步骤识别、skippedReason 与 renderReadyReason 透传', () => {
  assert.equal(model.isOptionalSourceStep({ title: '参考视频分析（仅在提供参考视频时）', instruction: '仅在提供 reference.mp4 时执行' }), true)
  assert.equal(model.isOptionalSourceStep({ title: '站 1 需求与音频分析', instruction: '读取用户音频并分析节拍' }), false)
  const steps = [step('s1'), step('s2')]
  const view = model.buildSourceStepView({
    steps,
    state: state([
      { id: 's1', status: 'completed', skippedReason: null },
      { id: 's2', status: 'completed', skippedReason: '无参考视频，跳过分析' },
    ], { canRender: false, renderReadyReason: '尚缺少项目出片入口 film.config.json，无法进入工作台渲染。' }),
  })
  assert.equal(view.steps[1].skippedReason, '无参考视频，跳过分析')
  assert.equal(view.canRender, false)
  assert.match(view.renderReadyReason ?? '', /film\.config\.json/)

  const editor = src('features/workflow/components/SourceSkillWorkflowEditor.tsx')
  assert.match(editor, /'\.srt',\s*'\.lrc',\s*'\.md',\s*'\.txt'/, '步骤上传支持 SRT/LRC 字幕歌词与 MD/TXT 资料')
  assert.match(editor, /toggleReferencePurpose/, '支持在素材胶囊上切换「用作素材 / 仅作参考」')
  assert.match(editor, /定位当前步骤/, '顶部只定位的按钮如实写「定位当前步骤」')
  assert.doesNotMatch(editor, /继续流程|开始制作/, '顶部不再用提交语义的文案')
  assert.match(editor, /rerunImpactSteps\(view, selected\.index\)/, '重做前列出受影响的后续步骤与成果')
  assert.match(editor, /activeStepId: selectedStepId/, '草稿与附件随当前步骤切换')
  assert.match(editor, /addReferences\(\[[\s\S]*?\], originStepId\)/, '迟到上传只回填出发步骤')
})

test('请求使用当前引擎选择，不默认换模型', () => {
  const hook = src('features/workflow/hooks/useSourceSkillWorkflow.ts')
  assert.match(hook, /readHarnessSelection\(\)/)
  assert.match(hook, /\.\.\.readHarnessSelection\(\)/)
  assert.doesNotMatch(hook, /model:\s*'/, '不硬写模型')
})

test('实际成果：图片/视频可预览，其它类型走查看/下载，不执行 HTML', () => {
  assert.equal(model.artifactPreviewKind('a/b/cover.PNG'), 'image')
  assert.equal(model.artifactPreviewKind('clip.mp4'), 'video')
  assert.equal(model.artifactPreviewKind('voice.wav'), 'audio')
  assert.equal(model.artifactPreviewKind('page.html'), 'file')
  assert.equal(model.artifactPreviewKind('SKILL.md'), 'file')
  assert.match(src('features/workflow/components/SourceSkillWorkflowEditor.tsx'), /<ArtifactPreview /)
  const code = src('features/workflow/components/ArtifactPreview.tsx')
  assert.match(code, /skillWorkflowArtifactUrl\(projectId, stepId, artifact\.path\)/, '成果来自步骤登记的受限接口')
  assert.doesNotMatch(code, /dangerouslySetInnerHTML/, '不执行 HTML')
  assert.doesNotMatch(code, /if '(file)'.*<iframe/s)
  assert.match(code, /title=\{`\$\{artifact\.path\} · \$\{artifact\.sha256\.slice/, '校验值只在悬停提示里')
})

test('长标题保留原文，卡片等高防连线折弯，窄窗详情作为可关闭浮层', () => {
  const css = src('features/workflow/styles/source-skill-workflow.css')
  assert.match(css, /\.ssw-card-title[\s\S]*?text-overflow:\s*ellipsis/)
  assert.match(css, /\.ssw-panel-heading[\s\S]*?overflow-wrap:\s*anywhere/)
  assert.match(css, /@media\s*\(max-width:\s*1180px\)[\s\S]*?\.ssw-panel\s*\{[\s\S]*?position:\s*absolute/)
  assert.ok(css.split('\n').every((line) => !line.includes('--acc:') && !line.includes('--tx:')), '不覆盖全局 token')
  assert.match(model.stepCardSummary({ outputs: ['a'] }).sub, /应交/)
})

test('保存位置不重建执行顺序：只写 sourceStepPositions，节点与边原样带回去', () => {
  const store = src('features/workflow/services/workflow/store.ts')
  assert.match(store, /sourceStepPositions\?: WorkflowDef\['sourceStepPositions'\] \| null/)
  const patch = store.slice(store.indexOf('saveWorkflow('), store.indexOf('duplicateWorkflow'))
  assert.match(patch, /nodes: patch\.nodes,\s*edges: patch\.edges/)
  assert.match(patch, /sourceStepPositions=structuredClone/)
})
