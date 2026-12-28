import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, apiMod, bindingMod, service, execMod, PresetReview, renderToStaticMarkup
const values = new Map()
globalThis.localStorage = {
  getItem: (k) => values.get(k) ?? null,
  setItem: (k, v) => {
    values.set(k, String(v))
    Object.defineProperty(globalThis.localStorage, k, { value: String(v), configurable: true, enumerable: true })
  },
  removeItem: (k) => {
    values.delete(k)
    delete globalThis.localStorage[k]
  },
}

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  apiMod = await server.ssrLoadModule('/src/api/skillPresets.ts')
  bindingMod = await server.ssrLoadModule('/src/features/workflow/services/workflowPresetBinding.ts')
  service = (await server.ssrLoadModule('/src/features/workflow/services/workflowService.ts')).workflowService
  execMod = await server.ssrLoadModule('/src/features/workflow/services/workflowExecution.ts')
  PresetReview = (await server.ssrLoadModule('/src/features/workflow/components/import/PresetReview.tsx')).PresetReview
  renderToStaticMarkup = (await import('react-dom/server')).renderToStaticMarkup
})

after(async () => {
  await server?.close()
  delete globalThis.localStorage
})

const samplePreset = (status = 'draft') => ({
  id: 'preset_logo_1',
  name: 'Logo 动画',
  description: '品牌 Logo 入场动画制作流程',
  status,
  skillPackageId: 'pkg_1',
  sourceRepo: 'boriwatopal/remotion-skills',
  skillPath: 'skills/logo-animation/SKILL.md',
  commitSha: '1234567890abcdef1234567890abcdef12345678',
  mappingVersion: 1,
  createdAt: '2026-11-18T00:00:00Z',
  updatedAt: '2026-11-18T00:00:00Z',
  activatedAt: status === 'active' ? '2026-11-18T01:00:00Z' : null,
  mapping: {
    name: 'Logo 动画',
    description: '品牌 Logo 入场动画',
    slug: 'logo-animation',
    promptScaffold: '品牌名：\nLogo 文件：\n主色调：\n时长与节奏：',
    defaults: { duration: '约 5 秒', ratio: '16:9' },
    requiredInputs: [
      { kind: 'asset', label: '品牌 Logo（SVG 优先）', required: true },
      { kind: 'text', label: '品牌色值说明', required: false },
    ],
    lookdevTemplate: '# 视觉方向\n突出标志轮廓光与金属质感',
    filmPlanTemplate: '# 导演处理\n0-1s 构图入场，1-4s 品牌定格',
    reviewChecklist: ['Logo 边缘是否清晰无锯齿', '品牌标准色是否准确'],
    guide: [
      {
        title: '入场动势',
        body: '使用弹簧曲线驱动缩放与位移',
        sources: ['skills/logo-animation/SKILL.md'],
      },
    ],
    components: [{ path: 'skills/logo-animation/LogoReveal.tsx', purpose: '基础 Logo 揭示组件' }],
    instructedCommands: [
      { command: 'npm run verify-svg', decision: 'replace-with-builtin', note: '用内置 SVG 检查替代' },
    ],
    stepMapping: [{ step: '导入 SVG 矢量标志', node: 'refs', note: '挂在素材节点' }],
    unmapped: [{ step: '发布到社交媒体尺寸变体', reason: '当前阶段仅输出单一画幅' }],
    truncatedSources: ['skills/logo-animation/EXTRA.md'],
  },
})

test('instructed command decisions never include auto-run', () => {
  const valuesOnly = apiMod.INSTRUCTED_COMMAND_DECISION_OPTIONS.map((o) => o.value)
  assert.deepEqual(valuesOnly, ['replace-with-builtin', 'manual-approval', 'ignore'])
  assert.equal(apiMod.INSTRUCTED_COMMAND_DECISION_OPTIONS.some((o) => /自动运行|auto/i.test(o.label + o.value)), false)
})

test('v2 actions and conditional inputs survive editor normalization, saving and workflow binding', async () => {
  const preset = samplePreset('active')
  const input = { kind: 'asset', label: '人物头像', required: false, requiredWhen: '人物排行模式' }
  const step = { step: '绘制按年份变化的排名', action: 'compose', node: 'create', note: '使用提供的数据集' }
  preset.mapping.requiredInputs = [input]
  preset.mapping.stepMapping = [step]
  preset.mapping.defaults = { duration: null, ratio: null }
  const normalized = apiMod.normalizePresetMapping(preset.mapping)
  assert.deepEqual(normalized.requiredInputs, [input])
  assert.deepEqual(normalized.stepMapping, [step])
  const graph = bindingMod.buildGraphFromSkillPreset({ ...preset, mapping: normalized })
  assert.deepEqual(graph.nodes.find(node => node.type === 'refs').params.requiredInputs, [input])
  let submitted
  const client = apiMod.createSkillPresetsResource({ put: async (_url, body) => { submitted = body; return preset } })
  await client.updatePresetMapping(preset.id, normalized)
  assert.deepEqual(submitted.stepMapping, [step])
  assert.deepEqual(submitted.requiredInputs, [input])
  assert.deepEqual(submitted.defaults, { duration: null, ratio: null })
})

test('skillPresets client routes and extracts 422 validation errors accurately', async () => {
  const { ApiError, parseErrorPayload } = await server.ssrLoadModule('/src/api/errors.ts')
  const parsed = parseErrorPayload(422, {
    error: {
      code: 'mapping_invalid',
      message: '映射校验失败',
      requestId: 'req_422',
      problems: [
        { field: 'components[0].path', message: '不存在于清单' },
        { field: 'instructedCommands', message: '缺少命令: npm test' },
      ],
    },
  })
  assert.equal(Array.isArray(parsed.details?.problems), true)
  assert.equal(parsed.details.problems.length, 2)

  const calls = []
  const fakeHttp = {
    get: async (url, opts) => { calls.push(['GET', url, opts]); return [samplePreset('active')] },
    post: async (url, body, opts) => {
      calls.push(['POST', url, body, opts])
      if (url.endsWith('/mappings')) {
        throw new ApiError({
          code: parsed.code,
          message: parsed.message,
          httpStatus: 422,
          details: parsed.details,
        })
      }
      return samplePreset('active')
    },
    put: async (url, body) => { calls.push(['PUT', url, body]); return samplePreset('draft') },
    del: async (url) => { calls.push(['DELETE', url]) },
  }
  const client = apiMod.createSkillPresetsResource(fakeHttp)

  const presets = await client.listPresets('active')
  assert.equal(presets.length, 1)
  assert.equal(calls[0][0], 'GET')
  assert.equal(calls[0][1], '/workflow-presets')

  await assert.rejects(
    () => client.generateMapping('pkg_1', 'skills/logo-animation/SKILL.md'),
    (err) => {
      const msgs = apiMod.extractPresetValidationErrors(err)
      assert.equal(msgs.length, 2)
      assert.match(msgs[0], /components\[0\]\.path/)
      return true
    },
  )

  await client.updatePresetMapping('preset_logo_1', samplePreset('draft').mapping)
  assert.equal(calls.at(-1)[0], 'PUT')
  assert.equal(calls.at(-1)[1], '/workflow-presets/preset_logo_1/mapping')

  await client.applyPresetToProject('prj_1', 'preset_logo_1')
  assert.equal(calls.at(-1)[0], 'POST')
  assert.equal(calls.at(-1)[1], '/projects/prj_1/workflow/preset')
  assert.deepEqual(calls.at(-1)[2], { presetId: 'preset_logo_1' })
})

test('F3 createFromSkillPreset keeps the scaffold as a hint only, and carries requiredInputs and reviewChecklist', async () => {
  values.set('fm-workflows-v2', '[]')
  const preset = samplePreset('active')
  const wf = service.createFromSkillPreset(preset, '我的 Logo 片')
  assert.equal(wf.skillPresetId, 'preset_logo_1')
  assert.equal(wf.skillPresetMeta?.name, 'Logo 动画')
  const promptNode = wf.nodes.find((n) => n.type === 'prompt')
  // 骨架只是填写提示：写进 text 会在首次运行时变成 prompt.original.md 里的「用户原文」
  assert.equal(promptNode.params.text, '')
  assert.match(promptNode.params.promptScaffold, /品牌名/)
  assert.equal(promptNode.params.duration, '约 5 秒')

  const seeded = service.createFromSkillPreset(preset, '带入首页输入', { seedPrompt: '给晨光咖啡做 Logo 动画' })
  assert.equal(seeded.nodes.find((n) => n.type === 'prompt').params.text, '给晨光咖啡做 Logo 动画', '只带入用户原话，不拼接骨架')
  const refsNode = wf.nodes.find((n) => n.type === 'refs')
  assert.ok(refsNode)
  assert.deepEqual(refsNode.params.requiredInputs, [
    { kind: 'asset', label: '品牌 Logo（SVG 优先）', required: true },
    { kind: 'text', label: '品牌色值说明', required: false },
  ])
  const reviewNode = wf.nodes.find((n) => n.type === 'review')
  assert.deepEqual(reviewNode.params.customChecklist, ['Logo 边缘是否清晰无锯齿', '品牌标准色是否准确'])

  promptNode.params.text = '品牌名：晨光咖啡\nLogo 文件：logo.svg\n主色调：琥珀\n时长与节奏：5 秒，前慢后快'
  const execRes = await execMod.executeWorkflow(wf, {
    resourceReferences: () => [],
    create: async () => ({ state: 'rendered', version: 1, artifactPath: 'v1.mp4' }),
    saveIO: async () => {},
    onStatus() {},
    cancelled: () => false,
  })
  assert.deepEqual(execRes.nodeIO['n-review'].outputs.notes.customChecklist, [
    'Logo 边缘是否清晰无锯齿',
    '品牌标准色是否准确',
  ])
})

test('F2 preset review shows unmapped/truncation info, enables editing in draft, and locks inputs when active', async () => {
  const { createElement } = await import('react')
  const draftMarkup = renderToStaticMarkup(
    createElement(PresetReview, {
      preset: samplePreset('draft'),
      onUpdated() {},
      onArchived() {},
      onUse() {},
    }),
  )
  assert.match(draftMarkup, />启用</)
  assert.match(draftMarkup, /保存草稿/)
  assert.match(draftMarkup, /发布到社交媒体尺寸变体/)
  assert.match(draftMarkup, /EXTRA\.md/)
  assert.doesNotMatch(draftMarkup, /<option[^>]*>[^<]*自动运行/)

  const activeMarkup = renderToStaticMarkup(
    createElement(PresetReview, {
      preset: samplePreset('active'),
      onUpdated() {},
      onArchived() {},
      onUse() {},
    }),
  )
  assert.match(activeMarkup, /已启用/)
  assert.match(activeMarkup, /用这个预设新建工作流/)
  assert.match(activeMarkup, /<input[^>]*disabled=""/)
  assert.doesNotMatch(activeMarkup, />启用</)
  assert.doesNotMatch(activeMarkup, /保存草稿/)
})

test('running with the untouched scaffold is rejected before any side effect', async () => {
  values.set('fm-workflows-v2', '[]')
  const wf = service.createFromSkillPreset(samplePreset('active'), '骨架未填')
  const promptNode = wf.nodes.find((n) => n.type === 'prompt')
  const { workflowGraphProblems } = await server.ssrLoadModule('/src/features/workflow/services/workflowGraph.ts')
  for (const text of [promptNode.params.promptScaffold, `  ${promptNode.params.promptScaffold.replace(/\n/g, '\n\n')}  `]) {
    promptNode.params.text = text
    assert.ok(workflowGraphProblems(wf.nodes, wf.edges).some((p) => /骨架/.test(p.message)), '骨架原样（含空白差异）不能运行')
  }
  let created = 0
  const res = await execMod.executeWorkflow(wf, { resourceReferences: () => [], create: async () => { created++; return {} }, saveIO: async () => {}, onStatus() {}, cancelled: () => false })
  assert.equal(res.status, 'failed')
  assert.equal(created, 0)

  promptNode.params.text = `${promptNode.params.promptScaffold}\n补充：结尾停留 1 秒`
  assert.equal(workflowGraphProblems(wf.nodes, wf.edges).some((p) => /骨架/.test(p.message)), false, '在骨架上填写过就可以运行')
})

test('source-bound preset verifies identity and passes skill without reapplying project files', async () => {
  const { installStudioHttpApi, createStudioApiClient, resetStudioHttpApi } = await server.ssrLoadModule('/src/api/index.ts')
  const { startDemoRun } = await server.ssrLoadModule('/src/features/workflow/services/workflowService.ts')
  const wf = service.createFromSkillPreset(samplePreset('active'), '明确绑定后制作')
  wf.projectId = 'prj_apply'
  wf.sourceSkillId = 'source-skill'
  wf.nodes.find(n => n.type === 'prompt').params.text = '给咖啡做个广告'
  const posts = []
  let binding = { workflowId: wf.id, skillId: wf.sourceSkillId, available: true }
  const client = createStudioApiClient({ config: { baseUrl: 'http://127.0.0.1:8080/api', mode: 'http' } })
  client.http.get = async path => {
    if (path === '/harnesses') return { items: [{ id: 'dsh-sdk', kind: 'sdk', status: 'available', capabilities: {} }] }
    if (path === '/harnesses/dsh-sdk/models') return { items: [{ id: 'local-test', isDefault: true }] }
    if (path.endsWith('/workflow-binding')) return binding
    if (path.endsWith('/skills')) return [{ id: wf.sourceSkillId, enabled: true }]
    if (path.endsWith('/workflow')) return { initialized: true }
    return []
  }
  client.http.put = async (_path, body) => ({ revision: 1, data: body.data })
  client.http.post = async (path, body) => {
    posts.push([path, body])
    if (path.endsWith('/workflow/preset')) throw new Error('运行不得重新应用预设')
    if (path.endsWith('/creation-jobs')) return { projectId: wf.projectId, requestId: body.requestId, sessionId: null, userMessageId: null,
      state: 'rendered', phase: 'completed', result: { state: 'rendered', version: 1, artifactPath: 'a.mp4', reply: 'done', agentMs: 10, durationInFrames: 30, width: 1920, height: 1080, fps: 30 }, error: null, createdAt: new Date().toISOString() }
    return {}
  }
  installStudioHttpApi(client)
  try {
    const run = await startDemoRun(wf, { projectId: wf.projectId, onEvent() {}, onNodeStatus() {} }).done
    assert.equal(run.status, 'awaiting_info', run.events.map(e => e.message).join(' / '))
    assert.equal(posts.some(([path]) => path.endsWith('/workflow/preset')), false)
    assert.equal(posts.find(([path]) => path.endsWith('/creation-jobs'))[1].skill, wf.sourceSkillId)
    assert.equal(posts.find(([path]) => path.endsWith('/creation-jobs'))[1].model, 'local-test')
    posts.length = 0
    binding = null
    const blocked = await startDemoRun(wf, { projectId: wf.projectId, onEvent() {}, onNodeStatus() {} }).done
    assert.equal(blocked.status, 'failed')
    assert.equal(posts.some(([path]) => path.endsWith('/creation-jobs')), false)
  } finally { resetStudioHttpApi() }
})

test('legacy preset without source binding cannot silently run without its intended skill', async () => {
  const { installStudioHttpApi, createStudioApiClient, resetStudioHttpApi } = await server.ssrLoadModule('/src/api/index.ts')
  const { startDemoRun } = await server.ssrLoadModule('/src/features/workflow/services/workflowService.ts')
  const wf = service.createFromSkillPreset(samplePreset('active'), '旧预设需确认绑定')
  wf.projectId = 'legacy-project'
  wf.nodes.find(n => n.type === 'prompt').params.text = '给咖啡做个广告'
  const posts = []
  const client = createStudioApiClient({ config: { baseUrl: 'http://127.0.0.1:8080/api', mode: 'http' } })
  client.http.get = async () => null
  client.http.put = async (_path, body) => ({ revision: 1, data: body.data })
  client.http.post = async path => { posts.push(path); return {} }
  installStudioHttpApi(client)
  try {
    const result = await startDemoRun(wf, { projectId: wf.projectId, onEvent() {}, onNodeStatus() {} }).done
    assert.equal(result.status, 'failed')
    assert.match(result.events.map(e => e.message).join(' / '), /应用/)
    assert.equal(posts.length, 0)
  } finally { resetStudioHttpApi() }
})

test('different skills with different stepMapping shapes produce visibly different graphs (P 轮：三套导入工作流曾经画出一模一样的节点)', () => {
  const makePreset = (id, stepMapping, requiredInputs = []) => {
    const preset = samplePreset('active')
    preset.id = id
    preset.mapping = { ...preset.mapping, requiredInputs, stepMapping }
    return preset
  }

  // music-mv：有素材步骤，也有技法步骤 → 应该同时画出 refs 和 capability 节点
  const music = makePreset('preset_music', [
    { step: '分析上传的音乐节拍', node: 'refs', action: 'collect-input' },
    { step: '选择已有的卡点转场技法', node: 'capability', action: 'select-technique' },
    { step: '按节拍合成画面', node: 'create', action: 'compose' },
  ], [{ kind: 'asset', label: '背景音乐', required: true }])

  // wallstreet-explainer：只有素材步骤，没有技法步骤 → 不应该画出 capability 节点
  const explainer = makePreset('preset_explainer', [
    { step: '核对数据来源表格', node: 'refs', action: 'collect-input' },
    { step: '渲染解读动画', node: 'create', action: 'render' },
  ], [{ kind: 'text', label: '数据表格', required: true }])

  // guizang-product-video-skill：没有素材步骤也没有技法步骤 → 都不画，只剩固定四节点
  const bare = makePreset('preset_bare', [
    { step: '明确产品卖点', node: 'prompt', action: 'define-intent' },
    { step: '制作产品展示画面', node: 'create', action: 'compose' },
  ])

  const musicGraph = bindingMod.buildGraphFromSkillPreset(music)
  const explainerGraph = bindingMod.buildGraphFromSkillPreset(explainer)
  const bareGraph = bindingMod.buildGraphFromSkillPreset(bare)

  const typesOf = (g) => g.nodes.map((n) => n.type).sort()
  assert.deepEqual(typesOf(musicGraph), ['capability', 'create', 'delivery', 'prompt', 'refs', 'review'])
  assert.deepEqual(typesOf(explainerGraph), ['create', 'delivery', 'prompt', 'refs', 'review'])
  assert.deepEqual(typesOf(bareGraph), ['create', 'delivery', 'prompt', 'review'])

  // 三套图的节点类型集合必须两两不同：这正是之前缺失的行为（三者曾完全一样）
  assert.notDeepEqual(typesOf(musicGraph), typesOf(explainerGraph))
  assert.notDeepEqual(typesOf(explainerGraph), typesOf(bareGraph))
  assert.notDeepEqual(typesOf(musicGraph), typesOf(bareGraph))

  // 节点卡上要能看到真实步骤文本（mappedSteps），不是空壳
  assert.deepEqual(
    musicGraph.nodes.find((n) => n.type === 'capability').params.mappedSteps,
    ['选择已有的卡点转场技法'],
  )
  assert.deepEqual(
    musicGraph.nodes.find((n) => n.type === 'create').params.mappedSteps,
    ['按节拍合成画面'],
  )
  assert.deepEqual(
    explainerGraph.nodes.find((n) => n.type === 'refs').params.mappedSteps,
    ['核对数据来源表格'],
  )

  // capability 节点存在时必须真的接进了画布（有连线进 create），不是孤立摆件
  const capEdge = musicGraph.edges.find((e) => e.source === 'n-capability' && e.target === 'n-create')
  assert.ok(capEdge, 'capability 节点必须连到制作节点，否则画了也没用')
})
