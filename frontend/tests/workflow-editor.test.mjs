import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, graph, service, templates, Preview, renderToStaticMarkup
const values = new Map()
globalThis.localStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: (k) => values.delete(k) }
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  graph = await server.ssrLoadModule('/src/features/workflow/services/workflowGraph.ts')
  templates = await server.ssrLoadModule('/src/features/workflow/model/workflowTemplates.ts')
  service = (await server.ssrLoadModule('/src/features/workflow/services/workflowService.ts')).workflowService
  Preview = (await server.ssrLoadModule('/src/features/workflow/components/WorkflowGraphPreview.tsx')).WorkflowGraphPreview
  renderToStaticMarkup = (await import('react-dom/server')).renderToStaticMarkup
})
after(async () => { await server?.close(); delete globalThis.localStorage })
const node = (id, type, text = '') => ({ id, type, position: { x: 0, y: 0 }, params: { text } })
const edge = (id, source, target, sourcePort = 'doc', targetPort = 'prompt') => ({ id, source, target, sourcePort, targetPort })

async function renderOverview(graph, plan) {
  const { WorkflowOverview } = await server.ssrLoadModule('/src/features/workflow/components/WorkflowOverview.tsx')
  const { createElement } = await import('react')
  return renderToStaticMarkup(createElement(WorkflowOverview, { graph, plan }))
}

test('目录预览保留跨级连线和前后置成员，忽略隐藏端点，不修改源定义', async () => {
  const graph = templates.promptFirstGraph('talking')
  graph.nodes.find(n => n.type === 'refs').hidden = true
  const plan = {
    members: { 'n-create': { botId: 'member-1', name: '项目导演', role: 'director' } },
    stations: [{ id: 'station-1', side: 'before' }, { id: 'station-2', side: 'after', member: { role: 'subtitle', botId: 'subtitle' } }],
  }
  const original = structuredClone({ graph, plan })
  const html = await renderOverview(graph, plan)
  assert.match(html, /6 个节点 · 6 条连线/)
  assert.match(html, /人工确认/)
  assert.match(html, /项目导演/)
  assert.match(html, /字幕语义断行/)
  assert.match(html, /来自 制作与渲染、审片与修改/)
  assert.doesNotMatch(html, /素材与参考/)
  assert.deepEqual({ graph, plan }, original)
})

test('空白定义保持空态，技能预览沿用已保存的步骤和成员', async () => {
  assert.match(await renderOverview({ nodes: [], edges: [] }), /画布中还没有节点/)
  const html = await renderOverview({ nodes: [{ ...node('skill-step:one', 'skill-step'), params: { title: '检查字幕', instruction: '对照口播' } }], edges: [] },
    { members: { 'skill-step:one': { botId: 'subtitle', role: 'subtitle' } }, stations: [] })
  assert.match(html, /检查字幕/)
  assert.match(html, /对照口播/)
  assert.match(html, /小字/)
  assert.doesNotMatch(html, /制作与渲染/)
})

async function renderBlueprint(workflow, stateKey = 'idle', liveSummary) {
  const { WorkflowBlueprintStage } = await server.ssrLoadModule('/src/features/workflow/components/WorkflowBlueprintStage.tsx')
  const { createElement } = await import('react')
  return renderToStaticMarkup(createElement(WorkflowBlueprintStage, { workflow, stateKey, liveSummary }))
}

test('工作流蓝图按实际连线、勾选项和制作模式显示，不根据运行状态推测审片进度', async () => {
  const workflow = templates.promptFirstGraph('general')
  const first = await renderBlueprint(workflow, 'running')
  assert.match(first, /草稿/)
  assert.match(first, /0\/5 项已核对/)
  assert.equal(first.match(/class="wfh-bp-wire/g)?.length, workflow.edges.length)
  workflow.nodes.find(n => n.type === 'create').params.mode = 'prototype'
  workflow.nodes.find(n => n.type === 'review').params = { customChecklist: ['校对片名', '校对片名'], checks: { 校对片名: true } }
  workflow.edges = []
  const next = await renderBlueprint(workflow, 'done')
  assert.match(next, /原型/)
  assert.match(next, /1\/6 项已核对/)
  assert.doesNotMatch(next, /wfh-bp-wire/)
})

test('分阶段蓝图逐个列出模板阶段及存在的检查点', async () => {
  const workflow = { ...templates.structuredGraph(), path: 'structured' }
  const html = await renderBlueprint(workflow)
  for (const stage of templates.STRUCTURED_STAGES) assert.ok(html.includes(stage.label))
  assert.equal(html.match(/wfh-phase-gates/g)?.length, workflow.nodes.filter(n => n.type === 'gate').length)
})

test('技能蓝图只标注运行状态，不绘制无来源的进度条', async () => {
  const workflow = { sourceGraphMode: 'steps-v1', nodes: [node('one', 'step')], edges: [] }
  const html = await renderBlueprint(workflow, 'running', { steps: [{ id: 'one', status: 'running' }] })
  assert.match(html, /运行中/)
  assert.doesNotMatch(html, /wfh-bp-meter-fill/)
})

test('actual graph validation rejects empty, missing inputs and missing prompts before execution', () => {
  assert.match(graph.workflowGraphProblems([], [])[0].message, /没有节点/)
  assert.match(graph.workflowGraphProblems([node('p', 'prompt')], [])[0].message, /写下需求/)
  assert.match(graph.workflowGraphProblems([node('c', 'create')], [])[0].message, /缺少/)
})
test('real preset graph validates after setting its actual prompt', () => {
  const g = templates.promptFirstGraph('general')
  g.nodes.find((n) => n.type === 'prompt').params.text = '测试创作要求'
  assert.deepEqual(graph.workflowGraphProblems(g.nodes, g.edges), [])
})
test('invalid port types, removed endpoints and multiple sources are rejected', () => {
  const nodes = [node('p', 'prompt', '内容'), node('q', 'prompt', '其他'), node('c', 'create')]
  assert.ok(graph.workflowGraphProblems(nodes, [edge('a', 'p', 'c', 'missing')]).some((p) => /失效/.test(p.message)))
  assert.ok(graph.workflowGraphProblems(nodes, [edge('a', 'gone', 'c')]).some((p) => /失效/.test(p.message)))
  assert.ok(graph.workflowGraphProblems(nodes, [edge('a', 'p', 'c'), edge('b', 'q', 'c')]).some((p) => /只能连接一个/.test(p.message)))
})
test('cycles and duplicate IDs cannot silently enter a run', () => {
  assert.match(graph.workflowGraphProblems([node('a', 'prompt', '内容'), node('a', 'create')], [])[0].message, /重复/)
  const nodes = [node('a', 'delivery'), node('b', 'delivery')]
  const edges = [edge('a', 'a', 'b', 'render', 'render'), edge('b', 'b', 'a', 'render', 'render')]
  assert.ok(graph.workflowGraphProblems(nodes, edges).some((p) => /循环/.test(p.message)))
})
test('产物随当前服务和原项目解析，忽略旧端口及外部地址，拒绝串运行', async () => {
  const { workflowArtifactMedia } = await server.ssrLoadModule('/src/features/workflow/services/workflow/renderEvidence.ts')
  const run = { id: 'r', projectId: 'project-a', demo: false }
  const ref = { state: 'rendered', version: 1, runId: 'r', artifactPath: 'out/成片 1.mp4', file: 'https://example.org/stale.mp4' }
  const media = (data, owner = run) => workflowArtifactMedia({ demo: false, content: JSON.stringify(data) }, owner)
  const url = new URL(media(ref))
  assert.equal(url.pathname, '/api/projects/project-a/artifacts/content')
  assert.equal(url.searchParams.get('path'), ref.artifactPath)
  assert.equal(media({ ...ref, file: undefined }), url.href)
  assert.equal(media({ real: true, artifactPath: ref.artifactPath, version: 1 }), url.href)
  assert.equal(media({ file: ref.file }), null)
  assert.equal(media(ref, { ...run, projectId: undefined }), null)
  assert.equal(media(ref, { ...run, demo: true }), null)
  assert.equal(media({ ...ref, runId: 'other' }), null)
  assert.equal(media({ ...ref, state: 'awaiting_info' }), null)
  assert.equal(workflowArtifactMedia({ demo: false, content: 'broken' }, run), null)
  assert.equal(workflowArtifactMedia({ demo: true, content: JSON.stringify(ref) }, run), null)
})
test('无后端未就绪时不自动注入演示工作流，且忽略未同步的历史自动种子并保留用户工作流', () => {
  values.clear()
  assert.deepEqual(service.listWorkflows(), [])
  assert.equal(values.has('fm-workflows-v2'), false, '无后端时不得向 localStorage 写入种子数据')

  // 若旧缓存残留未同步的默认演示种子 + 一条用户自建工作流，仅保留用户工作流
  values.set('fm-workflows-v2', JSON.stringify([
    { id: 'wf-token-pf', name: 'Token 科普视频', description: '', path: 'prompt-first', presetId: 'talking', projectId: 'token', revision: 1, schemaVersion: 2, createdAt: '2026-12-21T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z', nodes: [], edges: [] },
    { id: 'wf-user-custom', name: '我的真实流程', description: '', path: 'prompt-first', presetId: 'general', projectId: null, revision: 1, schemaVersion: 2, createdAt: '2026-12-21T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z', nodes: [], edges: [] },
  ]))
  const list = service.listWorkflows()
  assert.equal(list.length, 1)
  assert.equal(list[0].id, 'wf-user-custom')
})

test('empty creation, saved project association and copies use the actual store', () => {
  values.set('fm-workflows-v2', '[]')
  const wf = service.createEmpty('画布测试')
  assert.equal(wf.projectId, null)
  assert.deepEqual(wf.nodes, [])
  const saved = service.saveWorkflow(wf.id, { projectId: 'prj_test', nodes: [node('p', 'prompt', '要求')], edges: [] })
  assert.equal(saved.projectId, 'prj_test')
  assert.equal(saved.revision, 2)
  const copy = service.duplicateWorkflow(wf.id)
  assert.notEqual(copy.id, wf.id)
  copy.nodes[0].params.text = '新内容'
  assert.equal(service.getWorkflow(wf.id).nodes[0].params.text, '要求')
  service.deleteWorkflow(copy.id); service.deleteWorkflow(wf.id)
  assert.deepEqual(service.listWorkflows(), [])
})
test('preview renders real saved labels and connections without mounting React Flow', async () => {
  const { createElement } = await import('react')
  const g = templates.promptFirstGraph('general')
  const before = JSON.stringify(g)
  const markup = renderToStaticMarkup(createElement(Preview, g))
  assert.match(markup, /创作需求/)
  assert.match(markup, /wf-sb-edge/)
  assert.doesNotMatch(markup, /react-flow|<video|<iframe/)
  assert.equal(JSON.stringify(g), before)
})
test('structured preview resolves parent geometry without modifying lane nodes', async () => {
  const { createElement } = await import('react')
  const g = templates.structuredGraph()
  const before = JSON.stringify(g)
  const markup = renderToStaticMarkup(createElement(Preview, g))
  assert.doesNotMatch(markup, /NaN|undefined/)
  assert.equal(JSON.stringify(g), before)
})
test('catalog previews include each visible node without mutating either workflow template', async () => {
  const { createElement } = await import('react')
  for (const template of [templates.promptFirstGraph('general'), templates.structuredGraph()]) {
    const snapshot = structuredClone(template)
    const markup = renderToStaticMarkup(createElement(Preview, { ...template, variant: 'strip' }))
    const visibleNodes = template.nodes.filter((item) => item.type !== 'lane' && !item.hidden)
    assert.equal((markup.match(/class="wf-sb"/g) ?? []).length, visibleNodes.length)
    assert.equal((markup.match(/class="wf-sb-gate"/g) ?? []).length, visibleNodes.filter((item) => item.type === 'gate').length)
    assert.doesNotMatch(markup, /NaN|undefined|Infinity/)
    assert.deepEqual(template, snapshot)
  }
})
test('catalog previews omit hidden branches and do not invent empty graph nodes', async () => {
  const { createElement } = await import('react')
  const nodes = [node('root', 'prompt'), node('visible', 'create'), { ...node('hidden', 'create'), hidden: true }]
  const edges = [edge('live', 'root', 'visible'), edge('hidden', 'root', 'hidden')]
  const markup = renderToStaticMarkup(createElement(Preview, { nodes, edges, variant: 'strip' }))
  assert.equal((markup.match(/class="wf-sb-edge"/g) ?? []).length, 1)
  assert.equal((markup.match(/class="wf-sb"/g) ?? []).length, 2)
  const empty = renderToStaticMarkup(createElement(Preview, { nodes: [], edges: [], variant: 'strip' }))
  assert.match(empty, /wf-graph-empty/)
  assert.doesNotMatch(empty, /wf-sb-cell/)
})
test('layout is deterministic across repeated Strict Mode invocations and respects measured height', () => {
  const nodes = [{ id: 'a', height: 380 }, { id: 'b', height: 100 }, { id: 'c', height: 220 }]
  const before = JSON.stringify(nodes)
  const first = graph.workflowLayoutPositions(nodes, [{ source: 'a', target: 'c' }])
  assert.deepEqual(graph.workflowLayoutPositions(nodes, [{ source: 'a', target: 'c' }]), first)
  assert.equal(first.a.y, 0)
  assert.ok(first.b.y >= 444)
  assert.ok(first.c.x > first.a.x)
  assert.equal(JSON.stringify(nodes), before)
})
test('structured evaluation checks graph safety without requiring missing artifacts to exist', () => {
  const g = templates.structuredGraph()
  assert.deepEqual(graph.workflowGraphProblems(g.nodes, g.edges, { validateInputs: false }), [])
})
test('legacy generated lanes upgrade without moving custom layouts or mutating stored records', () => {
  const nodes = [
    { id: 'lane-0', type: 'lane', position: { x: 30, y: 30 }, height: 148, params: { stage: 0 } },
    { id: 'a', type: 'artifact', parentId: 'lane-0', position: { x: 24, y: 44 }, params: { kind: 'intent-brief' } },
  ]
  const before = JSON.stringify(nodes)
  assert.equal(graph.upgradeLegacyStructuredLayout(nodes)[0].height, 300)
  assert.equal(JSON.stringify(nodes), before)
  const custom = structuredClone(nodes); custom[0].position.x = 80
  assert.equal(graph.upgradeLegacyStructuredLayout(custom), custom)
  const movedChild = structuredClone(nodes); movedChild[1].position.y = 80
  assert.equal(graph.upgradeLegacyStructuredLayout(movedChild), movedChild)
})
test('failed persistent writes never report a successful creation or save', () => {
  const actual = globalThis.localStorage.setItem
  globalThis.localStorage.setItem = () => { throw new Error('quota exceeded') }
  try { assert.throws(() => service.createEmpty('不可保存'), /未能保存/) }
  finally { globalThis.localStorage.setItem = actual }
  assert.deepEqual(service.listWorkflows(), [])
})

test('run identity never projects another version, project, unsaved graph or legacy record', async () => {
  const { runMatchesDefinition } = await server.ssrLoadModule('/src/features/workflow/services/workflowPresentation.ts')
  const wf = { id: 'w', revision: 3, projectId: 'p' }
  const run = { workflowId: 'w', revision: 3, projectId: 'p' }
  assert.equal(runMatchesDefinition(run, wf, false), true)
  for (const other of [{ ...run, revision: 2 }, { ...run, projectId: 'q' }, { ...run, projectId: undefined }, { ...run, workflowId: 'another' }]) {
    assert.equal(runMatchesDefinition(other, wf, false), false)
  }
  assert.equal(runMatchesDefinition(run, wf, true), false)
  assert.equal(runMatchesDefinition(null, wf, false), false)
  assert.equal(runMatchesDefinition({ ...run, projectId: null }, { ...wf, projectId: null }, false), true)
})
test('legacy run labels do not invent demo status from missing video', async () => {
  const { workflowRunLabel } = await server.ssrLoadModule('/src/features/workflow/services/workflowPresentation.ts')
  assert.match(workflowRunLabel({ executionMode: 'project', artifacts: [] }), /项目运行/)
  assert.match(workflowRunLabel({ executionMode: 'demo', artifacts: [] }), /演示/)
  assert.match(workflowRunLabel({ artifacts: [] }), /类型未记录/)
  assert.match(workflowRunLabel({ artifacts: [{ demo: false }] }), /真实产物/)
})
test('card copy uses real prompt and project data, missing association is explicit', async () => {
  const { workflowBrief, workflowProjectLabel } = await server.ssrLoadModule('/src/features/workflow/services/workflowPresentation.ts')
  assert.equal(workflowBrief({ nodes: [{ type: 'prompt', params: { text: '产品广告\n蓝色画面' } }], description: 'old' }), '产品广告 蓝色画面')
  assert.equal(workflowBrief({ nodes: [], description: '' }), '')
  assert.equal(workflowProjectLabel('p', [{ id: 'p', name: '真实项目' }]), '真实项目')
  assert.match(workflowProjectLabel('missing', []), /不在当前列表/)
  assert.match(workflowProjectLabel('missing', [], false, true), /读取失败/)
  assert.match(workflowProjectLabel(null, []), /未关联/)
})
test('real demo executor persists immutable project, version, mode and node labels', async () => {
  const { startDemoRun } = await server.ssrLoadModule('/src/features/workflow/services/workflowService.ts')
  const wf = service.createFromPath('prompt-first', 'general', '运行归属验证')
  const prompt = wf.nodes.find((n) => n.type === 'prompt'); prompt.params.text = '演示需求'
  const handle = startDemoRun(wf, { onEvent() {}, onNodeStatus() {} })
  const run = await handle.done
  assert.equal(run.projectId, null)
  assert.equal(run.revision, wf.revision)
  assert.equal(run.executionMode, 'demo')
  assert.equal(run.nodeLabels[prompt.id], '创作需求')
  const stored = service.listRuns(wf.id)[0]
  assert.equal(stored.executionMode, 'demo')
  assert.equal(stored.projectId, null)
  assert.ok(stored.nodeStatus[prompt.id])
})

test('port executor follows connected prompts and stops downstream on failure', async () => {
  const { executeWorkflow }=await server.ssrLoadModule('/src/features/workflow/services/workflowExecution.ts')
  const wf=service.createFromPath('prompt-first','general','真实端口测试')
  wf.nodes.find(n=>n.type==='prompt').params.text='已连接的需求'
  wf.nodes.unshift({...node('unused','prompt','未连接的需求')})
  let got
  const result=await executeWorkflow(wf,{resourceReferences:()=>[],create:async(id,input)=>{got=input;return {state:'rendered',version:1,artifactPath:'x.mp4'}},saveIO:async()=>{},onStatus(){},cancelled:()=>false})
  assert.equal(result.status,'awaiting_info');assert.equal(got.prompt,'已连接的需求')
  assert.equal(result.nodeIO['n-create']?.inputs.prompt,'已连接的需求')
  const statuses=[]
  const failed=await executeWorkflow(wf,{resourceReferences:()=>[],create:async()=>({state:'failed',reply:'服务不可达'}),saveIO:async()=>{},onStatus:(id,s)=>statuses.push([id,s]),cancelled:()=>false})
  assert.equal(failed.status,'failed');assert.ok(statuses.some(([id,s])=>id==='n-review'&&s==='skipped'))
})

test('F1 templates use prompt -> create -> review -> delivery and do not hardcode token on refs', () => {
  const g = templates.promptFirstGraph('general')
  assert.deepEqual(g.nodes.map((n) => n.type), ['prompt', 'create', 'review', 'delivery'])
  assert.equal(g.nodes.some((n) => ['lookdev', 'filmplan', 'finishing'].includes(n.type)), false)
  const talking = templates.promptFirstGraph('talking')
  assert.ok(talking.nodes.some((n) => n.type === 'refs'))
  assert.notEqual(templates.pfDefaultParams('refs').projectId, 'token')
  assert.equal(templates.pfDefaultParams('refs').projectId, '')
})

test('F2 pure migration removes lookdev/filmplan into legacyDrafts, converts finishing to delivery, and avoids IO on read', async () => {
  const { migrateWorkflowDefinition } = await server.ssrLoadModule('/src/features/workflow/services/workflowMigration.ts')
  const { executeWorkflow } = await server.ssrLoadModule('/src/features/workflow/services/workflowExecution.ts')
  const legacyWf = {
    id: 'wf-legacy-1',
    name: '旧工作流',
    description: '',
    path: 'prompt-first',
    presetId: 'general',
    projectId: null,
    revision: 4,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    nodes: [
      node('n-p', 'prompt', '原始提示词'),
      { id: 'n-look', type: 'lookdev', position: { x: 10, y: 10 }, params: { summary: '高对比胶片质感' } },
      { id: 'n-plan', type: 'filmplan', position: { x: 20, y: 20 }, params: { summary: '三幕推进' } },
      node('n-c', 'create'),
      node('n-r', 'review'),
      { id: 'n-fin-keep', type: 'finishing', position: { x: 500, y: 150 }, params: { notes: '保留打磨备注' } },
    ],
    edges: [
      edge('e1', 'n-p', 'n-look', 'doc', 'prompt'),
      edge('e2', 'n-look', 'n-c', 'doc', 'look'),
      edge('e3', 'n-plan', 'n-c', 'doc', 'plan'),
      edge('e4', 'n-p', 'n-c', 'doc', 'prompt'),
      edge('e5', 'n-c', 'n-r', 'render', 'render'),
      edge('e6', 'n-c', 'n-fin-keep', 'render', 'render'),
      edge('e7', 'n-r', 'n-fin-keep', 'notes', 'notes'),
    ],
  }
  const before = JSON.stringify(legacyWf)
  const migrated = migrateWorkflowDefinition(legacyWf)
  assert.equal(JSON.stringify(legacyWf), before)
  assert.equal(migrated.schemaVersion, 2)
  assert.deepEqual(migrated.legacyDrafts, { lookdev: '高对比胶片质感', filmplan: '三幕推进' })
  assert.equal(migrated.nodes.some((n) => n.type === 'lookdev' || n.type === 'filmplan' || n.type === 'finishing'), false)
  const deliveryNode = migrated.nodes.find((n) => n.id === 'n-fin-keep')
  assert.equal(deliveryNode?.type, 'delivery')
  assert.equal(deliveryNode?.params.notes, '保留打磨备注')
  assert.equal(migrated.edges.some((e) => e.source === 'n-look' || e.target === 'n-look' || e.source === 'n-plan'), false)
  assert.ok(migrated.edges.some((e) => e.source === 'n-c' && e.target === 'n-fin-keep' && e.targetPort === 'render'))
  assert.ok(migrated.edges.some((e) => e.source === 'n-r' && e.target === 'n-fin-keep' && e.targetPort === 'notes'))

  // 读存储只做内存迁移，不回写 localStorage，保存时才写回
  values.set('fm-workflows-v2', JSON.stringify([legacyWf]))
  const loaded = service.getWorkflow('wf-legacy-1')
  assert.equal(loaded.schemaVersion, 2)
  assert.equal(JSON.parse(values.get('fm-workflows-v2'))[0].schemaVersion, undefined)
  const saved = service.saveWorkflow('wf-legacy-1', { nodes: loaded.nodes, edges: loaded.edges })
  assert.equal(saved.schemaVersion, 2)
  assert.equal(JSON.parse(values.get('fm-workflows-v2'))[0].schemaVersion, 2)

  // 执行器不再接受未迁移的旧节点
  const rejected = await executeWorkflow(legacyWf, {
    resourceReferences: () => [],
    create: async () => ({ state: 'rendered' }),
    saveIO: async () => {},
    onStatus() {},
    cancelled: () => false,
  })
  assert.equal(rejected.status, 'failed')
  assert.match(rejected.error, /已停用/)
})

test('delivery node is deterministic and cycle rerun clears create/review/delivery and passes correction', async () => {
  const { executeWorkflow } = await server.ssrLoadModule('/src/features/workflow/services/workflowExecution.ts')
  const g = templates.promptFirstGraph('general')
  g.nodes.find((n) => n.type === 'prompt').params.text = '原生需求'

  // 1. 审片未通过 -> 停在等待审片通过
  const unreviewed = await executeWorkflow(g, {
    resourceReferences: () => [],
    create: async () => ({ state: 'rendered', version: 2, artifactPath: 'renders/v2.mp4', runId: 'run-2' }),
    saveIO: async () => {},
    onStatus() {},
    cancelled: () => false,
  })
  assert.equal(unreviewed.status, 'awaiting_info')
  assert.equal(unreviewed.nodeIO['n-delivery'].outputs.delivered, false)
  assert.match(unreviewed.nodeIO['n-delivery'].outputs.reason, /等待审片通过/)

  // 2. 审片通过的是旧版本(v1 != v2) -> 仍停在等待审片通过
  const staleReview = structuredClone(g)
  staleReview.nodes.find((n) => n.type === 'review').params = {
    checks: { done: true, rework: false },
    reviewedRunId: 'run-2',
    reviewedVersion: 1,
    reviewedArtifactPath: 'renders/v1.mp4',
  }
  const staleRes = await executeWorkflow(staleReview, {
    resourceReferences: () => [],
    create: async () => ({ state: 'rendered', version: 2, artifactPath: 'renders/v2.mp4', runId: 'run-2' }),
    saveIO: async () => {},
    onStatus() {},
    cancelled: () => false,
  })
  assert.equal(staleRes.status, 'awaiting_info')
  assert.match(staleRes.nodeIO['n-delivery'].outputs.reason, /旧版本/)

  // 3. 审片通过的就是最新渲染(v2) -> 交付成功输出这次渲染
  const okReview = structuredClone(g)
  okReview.nodes.find((n) => n.type === 'review').params = {
    checks: { done: true, rework: false },
    reviewedRunId: 'run-2',
    reviewedVersion: 2,
    reviewedArtifactPath: 'renders/v2.mp4',
  }
  const okRes = await executeWorkflow(okReview, {
    resourceReferences: () => [],
    create: async () => ({ state: 'rendered', version: 2, artifactPath: 'renders/v2.mp4', runId: 'run-2' }),
    saveIO: async () => {},
    onStatus() {},
    cancelled: () => false,
  })
  assert.equal(okRes.status, 'completed')
  assert.equal(okRes.nodeIO['n-delivery'].outputs.delivered, true)
  assert.equal(okRes.nodeIO['n-delivery'].outputs.render.version, 2)

  // 4. 审片选需要修改 -> 清掉 create/review/delivery 旧结果，重跑制作循环并传入 correction
  const reworkWf = structuredClone(g)
  reworkWf.nodes.find((n) => n.type === 'review').params = {
    checks: { done: false, rework: true },
    issues: '片头字幕再放大一些',
  }
  let createCalls = 0
  let receivedInput = null
  const reworkRes = await executeWorkflow(reworkWf, {
    completedIO: {
      'n-prompt': { label: '创作需求', inputs: {}, outputs: { doc: '已保存的原始需求' } },
      'n-create': { label: '制作与渲染', inputs: { prompt: '已保存的原始需求' }, outputs: { render: { state: 'rendered', version: 1, artifactPath: 'v1.mp4' } } },
      'n-review': { label: '审片与修改', inputs: {}, outputs: { notes: { approved: false } } },
      'n-delivery': { label: '交付', inputs: {}, outputs: { delivered: false } },
    },
    resourceReferences: () => [],
    create: async (_id, input) => {
      createCalls += 1
      receivedInput = input
      return { state: 'rendered', version: 2, artifactPath: 'renders/v2.mp4', runId: 'run-2' }
    },
    saveIO: async () => {},
    onStatus() {},
    cancelled: () => false,
  })
  assert.equal(createCalls, 1)
  assert.equal(receivedInput.prompt, '已保存的原始需求')
  assert.equal(receivedInput.correction, '片头字幕再放大一些')
  assert.equal(reworkRes.nodeIO['n-create'].outputs.render.version, 2)
  assert.equal(reworkRes.status, 'awaiting_info')
})

/* 按真实顺序：第一次运行渲染出 v2 后停在等待审片 → 用户审片通过 v2（保存使 revision 变化）→ 继续交付。
   create 一旦被再次调用就会走 HTTP 并失败，所以运行状态为 completed 即证明没有重新渲染。 */
async function awaitingDeliveryRun() {
  const mod = await server.ssrLoadModule('/src/features/workflow/services/workflowService.ts')
  const wf = mod.workflowService.createFromPath('prompt-first', 'general', '交付测试', { projectId: 'p-deliver', seedPrompt: '原始需求' })
  const id = (type) => wf.nodes.find((n) => n.type === type).id
  const render = { state: 'rendered', version: 2, artifactPath: 'renders/v2.mp4', runId: 'run-deliver' }
  const run = {
    id: 'run-deliver', workflowId: wf.id, workflowName: wf.name, revision: wf.revision, projectId: 'p-deliver',
    executionMode: 'project', nodeLabels: {}, definition: structuredClone(wf), nodeRequestIds: {},
    nodeIO: {
      [id('prompt')]: { label: '创作需求', inputs: {}, outputs: { doc: '原始需求' } },
      [id('create')]: { label: '制作与渲染', inputs: { prompt: '原始需求' }, outputs: { render } },
      [id('review')]: { label: '审片与修改', inputs: { render }, outputs: { notes: { render, approved: false, rework: false } } },
      [id('delivery')]: { label: '交付', inputs: {}, outputs: { render: null, delivered: false, status: 'awaiting_review', reason: '等待审片通过' } },
    },
    status: 'awaiting_info', task: { id: 'run-deliver', kind: 'modify', status: 'awaiting_info', mock: false, title: wf.name, createdAt: new Date().toISOString() },
    events: [], artifacts: [], changes: null, nodeStatus: {}, startedAt: new Date().toISOString(), finishedAt: null, demo: false,
  }
  const setReview = (params) => {
    const current = mod.workflowService.getWorkflow(wf.id)
    return mod.workflowService.saveWorkflow(wf.id, {
      nodes: current.nodes.map((n) => (n.type === 'review' ? { ...n, params: { ...n.params, ...params } } : n)),
      edges: current.edges,
    })
  }
  return { mod, wf, id, run, setReview }
}
const quiet = { onEvent() {}, onNodeStatus() {} }

test('返工得到下一版后回到待审片，原记录、新决定与缺片状态不被覆盖', async () => {
  const { reviewParamsForRender } = await server.ssrLoadModule('/src/features/workflow/services/workflow/renderEvidence.ts')
  const { run, id } = await awaitingDeliveryRun()
  const reviewId = id('review')
  const params = { checks: { rework: true }, issues: '调大字幕', decidedAt: 'before' }
  run.definition.nodes.find(n => n.id === reviewId).params = params
  run.submittedReworkSignature = 'sent'
  assert.equal(reviewParamsForRender(run, reviewId, params).checks.rework, false)
  assert.equal(params.checks.rework, true)
  assert.equal(reviewParamsForRender(run, reviewId, { ...params, decidedAt: 'after' }).checks.rework, true)
  assert.equal(reviewParamsForRender({ ...run, nodeIO: {} }, reviewId, params).checks.rework, true)
})

test('等待审片时定位接入交付的审片节点，仅同版通过后可交付', async () => {
  const { deliveryAction } = await server.ssrLoadModule('/src/features/workflow/services/workflow/renderEvidence.ts')
  const { workflowRunStatus } = await server.ssrLoadModule('/src/features/workflow/model/editorNodes.ts')
  const { wf, id, run, setReview } = await awaitingDeliveryRun()
  assert.equal(workflowRunStatus(run), '待审片交付')
  assert.equal(workflowRunStatus({ ...run, nodeIO: {} }), '等待补充')
  assert.deepEqual(deliveryAction(run, wf), { reviewId: id('review'), approved: false })
  const saved = setReview({ checks: { done: true }, reviewedVersion: 2, reviewedArtifactPath: 'renders/v2.mp4', reviewedRunId: run.id })
  assert.equal(deliveryAction(run, saved).approved, true)
  assert.equal(deliveryAction(run, setReview({ reviewedVersion: 1 })).approved, false)
  assert.equal(deliveryAction(run, setReview({ reviewedVersion: 2, checks: { rework: true } })).approved, false)
  assert.equal(deliveryAction(run, { ...saved, projectId: 'other' }), null)
  assert.equal(deliveryAction({ ...run, status: 'completed' }, saved), null)
})

test('continue delivery uses the latest saved review verdict and does not re-render', async t => {
  const fetchVideo = t.mock.method(globalThis, 'fetch', async () => new Response('v', { status: 206, headers: { 'content-type': 'video/mp4' } }))
  const { mod, wf, id, run, setReview } = await awaitingDeliveryRun()
  const saved = setReview({ checks: { done: true, rework: false }, reviewedVersion: 2, reviewedArtifactPath: 'renders/v2.mp4', reviewedRunId: 'run-deliver' })
  assert.notEqual(saved.revision, run.revision, '审片结论保存后 revision 会变，交付不能靠 revision 匹配')

  const finished = await mod.deliverProjectRun(run, mod.workflowService.getWorkflow(wf.id), quiet).done
  assert.equal(finished.status, 'completed', finished.events.map((e) => e.message).join(' / '))
  assert.equal(fetchVideo.mock.callCount(), 1)
  assert.equal(fetchVideo.mock.calls[0].arguments[1].headers.Range, 'bytes=0-0')
  assert.equal(finished.nodeIO[id('delivery')].outputs.delivered, true)
  assert.equal(finished.nodeIO[id('delivery')].outputs.render.version, 2)
  assert.deepEqual(finished.nodeIO[id('create')], run.nodeIO[id('create')], 'create 结果保留，不重新渲染')
})

test('plain resume of an awaiting delivery is re-evaluated instead of reported as completed', async () => {
  const { mod, id, run } = await awaitingDeliveryRun()
  const finished = await mod.resumeProjectRun(run, quiet).done
  assert.equal(finished.status, 'awaiting_info')
  assert.equal(finished.nodeIO[id('delivery')].outputs.delivered, false)
})

test('continue delivery refuses rework verdicts and changed graph structure', async () => {
  const rework = await awaitingDeliveryRun()
  rework.setReview({ checks: { done: false, rework: true }, issues: '第三镜太快' })
  assert.throws(() => rework.mod.deliverProjectRun(rework.run, rework.mod.workflowService.getWorkflow(rework.wf.id), quiet), /需要修改/)

  const changed = await awaitingDeliveryRun()
  const current = changed.mod.workflowService.getWorkflow(changed.wf.id)
  changed.mod.workflowService.saveWorkflow(changed.wf.id, {
    nodes: [...current.nodes, { id: 'n-extra-refs', type: 'refs', position: { x: 0, y: 0 }, params: { projectId: '', assetIds: [], refSegmentIds: [] } }],
    edges: current.edges,
  })
  assert.throws(() => changed.mod.deliverProjectRun(changed.run, changed.mod.workflowService.getWorkflow(changed.wf.id), quiet), /结构/)

  const notWaiting = await awaitingDeliveryRun()
  assert.throws(() => notWaiting.mod.deliverProjectRun({ ...notWaiting.run, status: 'completed' }, notWaiting.wf, quiet), /等待审片通过/)
})

test('spatialLayout：剧场汇流打破单线平铺（右双翼审片/交付错落），剪辑多轨分三轨排列，经典分层保持拓扑顺序', async () => {
  const { spatialLayout } = await server.ssrLoadModule('/src/features/workflow/model/graphLayout.ts')
  const sampleNodes = [
    { id: 'p', type: 'prompt' },
    { id: 'r', type: 'refs' },
    { id: 'c', type: 'create' },
    { id: 'v', type: 'review' },
    { id: 'd', type: 'delivery' },
  ]
  const sampleEdges = [
    { source: 'p', target: 'c' },
    { source: 'r', target: 'c' },
    { source: 'c', target: 'v' },
    { source: 'c', target: 'd' },
    { source: 'v', target: 'd' },
  ]
  const stage = spatialLayout(sampleNodes, sampleEdges, 'stage')
  assert.ok(stage.c.x > stage.p.x && stage.d.x > stage.c.x && stage.v.x > stage.c.x, '供料在左、主监视器居中、交付与审片在右')
  assert.ok(stage.v.y > stage.d.y, '剧场汇流中交付在右上、审片在右下形成闭环')

  const orbit = spatialLayout(sampleNodes, sampleEdges, 'orbit')
  assert.equal(orbit.p.y, 0, '剪辑多轨中供料位于上轨')
  assert.ok(orbit.c.y > orbit.p.y && orbit.v.y > orbit.c.y, '制作在中轨、审片反馈台在下轨')

  const layered = spatialLayout(sampleNodes, sampleEdges, 'layered')
  assert.ok(layered.v.x - layered.c.x >= 316 + 72, '制作节点与下一列之间保留完整连线空间')
  assert.ok(layered.d.x > layered.v.x && layered.v.x > layered.c.x, '经典分层保持严格拓扑列序')
})

test('review and delivery reject partial evidence and resolve renders via the connected output', async () => {
  const { connectedRender, approvedRender } = await server.ssrLoadModule('/src/features/workflow/services/workflow/renderEvidence.ts')
  const { run, wf, id } = await awaitingDeliveryRun()
  const review = id('review')
  const render = run.nodeIO[id('create')].outputs.render
  run.artifacts.unshift({ kind: 'render', nodeId: 'unrelated', demo: false, content: '{}' })
  assert.equal(connectedRender(run, wf, review), render)
  assert.equal(connectedRender({ ...run, demo: true }, wf, review), null)
  assert.equal(connectedRender(run, { ...wf, projectId: 'different' }, review), null)
  for (const invalid of [{ version: null }, { version: 0 }, { artifactPath: '' }, { state: 'failed' }, { runId: 'other' }]) {
    const copy = structuredClone(run)
    Object.assign(copy.nodeIO[id('create')].outputs.render, invalid)
    assert.equal(connectedRender(copy, wf, review), null)
  }
  const binding = { reviewedVersion: 2, reviewedArtifactPath: 'renders/v2.mp4', reviewedRunId: run.id }
  for (const key of Object.keys(binding)) assert.equal(approvedRender(render, { ...binding, [key]: undefined }), false)
  assert.equal(approvedRender(render, binding), true)
})

test('an unreadable file keeps delivery pending and changed production inputs block old operations', async t => {
  const { mod, wf, run, id, setReview } = await awaitingDeliveryRun()
  assert.throws(() => mod.retryFailedProjectRun({ ...run, status: 'failed' }, { ...quiet, projectId: 'foreign' }), /其他项目/)
  const saved = setReview({ checks: { done: true }, reviewedVersion: 2, reviewedArtifactPath: 'renders/v2.mp4', reviewedRunId: run.id })
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  const finished = await mod.deliverProjectRun(run, saved, quiet).done
  assert.equal(finished.status, 'awaiting_info')
  assert.match(finished.nodeIO[id('delivery')].outputs.reason, /无法读取/)
  const changed = mod.workflowService.saveWorkflow(wf.id, {
    nodes: wf.nodes.map(n => n.type === 'prompt' ? { ...n, params: { text: '另一版' } } : n), edges: wf.edges,
  })
  assert.throws(() => mod.deliverProjectRun(run, changed, quiet), /制作输入/)
  assert.throws(() => mod.resumeProjectRun(run, quiet), /制作输入/)
  assert.throws(() => mod.retryFailedProjectRun({ ...run, status: 'failed' }, quiet), /制作输入/)
})

test('reconnection polls the recorded request without initializing project or submitting another job', async () => {
  const { mod, run, id } = await awaitingDeliveryRun()
  const api = await server.ssrLoadModule('/src/api/index.ts')
  const calls = []
  run.status = 'running'
  run.nodeRequestIds[id('create') + ':0'] = 'previous-request'
  const result = run.nodeIO[id('create')].outputs.render
  for (const type of ['create', 'review', 'delivery']) delete run.nodeIO[id(type)]
  api.installStudioHttpApi({
    http: { get: async path => {
      calls.push(path)
      return { projectId: run.projectId, requestId: 'previous-request', state: 'rendered', result }
    } },
    artifacts: { contentUrl: () => 'fixture.mp4' },
  })
  try {
    const finished = await mod.resumeProjectRun(run, quiet).done
    assert.equal(finished.status, 'awaiting_info')
    assert.deepEqual(calls, ['/projects/p-deliver/creation-jobs/previous-request'])
  } finally { api.installStudioHttpApi(null) }
})

test('independent production branches finish before delivery waits and cannot share an approval', async () => {
  const { executeWorkflow } = await server.ssrLoadModule('/src/features/workflow/services/workflowExecution.ts')
  const g = templates.promptFirstGraph('general')
  g.nodes.find(n => n.type === 'prompt').params.text = '两份成片'
  const render = { state: 'rendered', version: 1, runId: 'run-branches', artifactPath: 'first.mp4' }
  g.nodes.find(n => n.type === 'review').params = {
    checks: { done: true }, reviewedVersion: 1, reviewedRunId: render.runId, reviewedArtifactPath: render.artifactPath,
  }
  g.nodes.push(node('second', 'create'))
  g.edges.push(edge('other-prompt', 'n-prompt', 'second'))
  g.edges.find(e => e.target === 'n-delivery' && e.targetPort === 'render').source = 'second'
  const calls = []
  const outcome = await executeWorkflow(g, {
    create: async id => { calls.push(id); return id === 'second' ? { ...render, artifactPath: 'second.mp4' } : render },
    resourceReferences: () => [], saveIO: async () => {}, onStatus() {}, cancelled: () => false,
  })
  assert.deepEqual(calls, ['n-create', 'second'])
  assert.equal(outcome.status, 'awaiting_info')
  assert.equal(outcome.nodeIO['n-delivery'].outputs.delivered, false)
})

test('轮询与运行记录同步同时断线，保留原作业等待接回', async () => {
  const { executeWorkflow } = await server.ssrLoadModule('/src/features/workflow/services/workflowExecution.ts')
  const g = templates.promptFirstGraph('general')
  g.nodes.find(n => n.type === 'prompt').params.text = '请求已受理'
  let attempts = 0
  const result = await executeWorkflow(g, {
    create: async () => { attempts++; throw Object.assign(new Error('制作结果未知'), { outcomeUnknown: true }) },
    resourceReferences: () => [], onStatus() {}, cancelled: () => false,
    saveIO: async () => { if (attempts) throw new Error('记录未同步') },
  })
  assert.equal(attempts, 1)
  assert.equal(result.status, 'running')
  assert.match(result.error, /制作结果未知.*未同步/)
})

test('第 61 条记录进入历史，旧的在途和待审片记录仍可找回', async () => {
  const { saveRuns, loadRuns, RUN_KEY } = await server.ssrLoadModule('/src/features/workflow/services/workflow/store.ts')
  const prior = values.get(RUN_KEY)
  try {
    const runs = Array.from({ length: 61 }, (_, i) => ({
      id: String(i), startedAt: new Date(1_000_000 + i * 1000).toISOString(), status: 'completed',
    }))
    const active = { ...runs[0], id: 'active', status: 'running' }
    const review = { ...runs[0], id: 'review', status: 'awaiting_info' }
    saveRuns([active, review, ...runs, runs[60]])
    const ids = loadRuns().map(run => run.id)
    assert.equal(ids[0], '60')
    assert.equal(ids.length, 62)
    assert.ok(!ids.includes('0') && ids.includes('active') && ids.includes('review'))
  } finally {
    if (prior === undefined) values.delete(RUN_KEY)
    else values.set(RUN_KEY, prior)
  }
})
