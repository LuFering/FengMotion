import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

let server
let apiMod
let harnessesApiMod
let harnessesModelMod
let harnessesHookMod
let selectionStoreMod
let selectionModelMod
let settingsModelMod
let botEngineMod
let botRunnerMod
let workbenchSubmitMod

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  const load = (p) => server.ssrLoadModule(`/src/${p}`)
  apiMod = await load('api/index.ts')
  harnessesApiMod = await load('api/harnesses.ts')
  harnessesModelMod = await load('features/harness/model/harnesses.ts')
  harnessesHookMod = await load('features/harness/hooks/useHarnesses.ts')
  selectionStoreMod = await load('features/harness/hooks/useHarnessSelection.ts')
  selectionModelMod = await load('features/harness/model/selection.ts')
  settingsModelMod = await load('features/settings/model/settings-model.ts')
  botEngineMod = await load('features/bots/components/useBotEngine.ts')
  botRunnerMod = await load('features/bots/services/botRunner.ts')
  workbenchSubmitMod = await load('features/workbench/hooks/submit/useWorkbenchSubmit.ts')
})

after(async () => {
  apiMod?.installStudioHttpApi(null)
  delete globalThis.localStorage
  await server?.close()
})

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

function installMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
  }
  return map
}

test('API 客户端：支持单项重探 query、可选描述字段与 POST /harnesses/{id}/options', async () => {
  const calls = []
  const fakeHttp = {
    get: async (path, options) => {
      calls.push({ method: 'GET', path, options })
      if (path === '/harnesses') {
        return {
          items: [
            {
              id: 'opencode',
              name: 'OpenCode',
              kind: 'acp',
              status: 'available',
              version: '2.6.4',
              note: null,
              checkedAt: '2026-12-25T10:00:00Z',
              reasonCode: null,
              stale: false,
              capabilities: { streaming: 'token', cancel: 'graceful', resume: true, tools: true, reasoning: true, readOnlyPlan: false },
            },
          ],
          cachedAt: '2026-12-25T10:00:00Z',
        }
      }
      return { items: [{ id: 'glm-5.4', label: 'GLM 5.4', isDefault: true }] }
    },
    post: async (path, body, options) => {
      calls.push({ method: 'POST', path, body, options })
      return {
        items: [{ id: 'glm-5.4', label: 'GLM 5.4', default: true, reasoningEfforts: ['low', 'medium', 'high', 'default'] }],
      }
    },
  }
  const resource = harnessesApiMod.createHarnessResource(fakeHttp)
  const list = await resource.list({ refresh: true, harnessId: 'opencode' })
  assert.equal(list.items.length, 1)
  assert.equal(list.items[0].checkedAt, '2026-12-25T10:00:00Z')
  assert.equal(list.items[0].capabilities.readOnlyPlan, false)
  assert.deepEqual(calls[0].options.query, { refresh: true, harnessId: 'opencode' })

  const opts = await resource.options('opencode', 'glm-5.4')
  assert.equal(calls[1].method, 'POST')
  assert.equal(calls[1].path, '/harnesses/opencode/options')
  assert.deepEqual(calls[1].body, { model: 'glm-5.4' })
  assert.deepEqual(opts[0].reasoningEfforts, ['low', 'medium', 'high', 'default'])
})

test('规范 ID、历史别名迁移、未知品牌中性展示与设置/全局选择持久化', () => {
  assert.equal(harnessesModelMod.normalizeHarnessId('deepseek'), 'dsh-sdk')
  assert.equal(harnessesModelMod.normalizeHarnessId('dsh-sdk'), 'dsh-sdk')
  assert.equal(harnessesModelMod.normalizeHarnessId('opencode'), 'opencode')
  assert.equal(harnessesModelMod.normalizeHarnessId(' Codex '), 'codex')
  assert.equal(harnessesModelMod.normalizeHarnessId('MyProvider'), 'MyProvider')
  assert.equal(harnessesModelMod.normalizeHarnessId('constructor'), 'constructor')
  assert.equal(harnessesModelMod.normalizeHarnessId('custom-agent'), 'custom-agent')

  const unknownBrand = harnessesModelMod.resolveHarnessBrand('custom-agent', 'My Custom Agent')
  assert.equal(unknownBrand.isKnownBrand, false)
  assert.equal(unknownBrand.name, 'My Custom Agent')
  assert.equal(unknownBrand.icon, harnessesModelMod.NEUTRAL_HARNESS_ICON)
  assert.notEqual(unknownBrand.icon, './assets/brand/deepseek.svg')

  // 设置持久化：迁移 deepseek -> dsh-sdk，保留 opencode / 未知品牌，不填充假模型 deepseek-chat
  installMemoryStorage()
  assert.equal(settingsModelMod.DEFAULT_SETTINGS.harness, 'dsh-sdk')
  assert.equal(settingsModelMod.DEFAULT_SETTINGS.model, '')
  assert.equal(settingsModelMod.normalizeSettings({ harness: 'deepseek', model: '' }).harness, 'dsh-sdk')
  assert.equal(settingsModelMod.normalizeSettings({ harness: 'deepseek', model: '' }).model, '')
  assert.equal(settingsModelMod.normalizeSettings({ harness: 'opencode', model: 'glm-5.4', reasoningEffort: 'high' }).harness, 'opencode')
  assert.equal(settingsModelMod.normalizeSettings({ harness: 'custom-acp', model: 'x' }).harness, 'custom-acp')

  // 全局选择持久化：支持全部新引擎与未知引擎 + 历史 deepseek 迁移
  for (const [saved, expected] of [
    ['deepseek', 'dsh-sdk'],
    ['opencode', 'opencode'],
    ['codex', 'codex'],
    ['claude', 'claude'],
    ['custom-acp', 'custom-acp'],
  ]) {
    installMemoryStorage({
      'fengmotion:engine-selection': JSON.stringify({ harness: saved, model: 'm-1', reasoningEffort: 'high' }),
    })
    selectionStoreMod.resetHarnessSelectionForTests()
    const loaded = selectionStoreMod.readHarnessSelection()
    assert.equal(loaded.harness, expected)
    assert.equal(loaded.model, 'm-1')
    assert.equal(loaded.reasoningEffort, 'high')
  }
})

test('单项重探（refreshHarness）与 ACP 模型懒加载（去重、失败不伪造、防旧响应覆盖）', async () => {
  const listCalls = []
  const modelCalls = []
  const optionCalls = []
  const gate1 = Promise.withResolvers()
  const gate2 = Promise.withResolvers()

  const opencodeDesc = {
    id: 'opencode',
    name: 'OpenCode',
    kind: 'acp',
    status: 'available',
    version: '2.6.4',
    note: null,
    checkedAt: '2026-12-25T10:00:00Z',
    capabilities: { streaming: 'token', cancel: 'graceful', resume: true, tools: true, reasoning: true, readOnlyPlan: true },
  }
  const codexDesc = {
    id: 'codex',
    name: 'Codex',
    kind: 'headless',
    status: 'misconfigured',
    version: '1.6.3',
    note: '未登录',
    reasonCode: 'login_required',
    capabilities: { streaming: 'token', cancel: 'graceful', resume: false, tools: true, reasoning: true, readOnlyPlan: false },
  }

  harnessesHookMod.resetHarnessProbeCache()
  apiMod.installStudioHttpApi({
    system: { capabilities: async () => ({ agent: { status: 'available' } }) },
    harnesses: {
      list: async (opts = {}) => {
        listCalls.push(opts)
        return { items: [opencodeDesc, codexDesc], cachedAt: '2026-12-25T10:00:00Z' }
      },
      models: async (id) => {
        modelCalls.push(id)
        if (id === 'opencode') return [{ id: 'glm-5.4', label: 'GLM 5.4', default: true }, { id: 'qwen-3', label: 'Qwen 3', default: false }]
        return []
      },
      options: async (id, model) => {
        optionCalls.push({ id, model })
        if (model === 'glm-5.4' && optionCalls.filter((c) => c.model === 'glm-5.4').length === 1) {
          return gate1.promise
        }
        if (model === 'glm-5.4') {
          return gate2.promise
        }
        throw new Error('options endpoint failed')
      },
    },
  })

  await harnessesHookMod.refreshHarnesses(true)
  assert.equal(harnessesHookMod.modelsOf(harnessesHookMod.getHarnessProbeSnapshot(), 'opencode').models[0].reasoningEfforts, undefined)

  // 并发去重：连续触发两次 glm-5.4 options 只发一次请求
  const p1 = harnessesHookMod.ensureModelOptions('opencode', 'glm-5.4')
  const p2 = harnessesHookMod.ensureModelOptions('opencode', 'glm-5.4')
  assert.equal(optionCalls.filter((c) => c.model === 'glm-5.4').length, 1)

  // force 重新请求后，旧响应晚到不得覆盖新响应
  const p3 = harnessesHookMod.ensureModelOptions('opencode', 'glm-5.4', { force: true })
  assert.equal(optionCalls.filter((c) => c.model === 'glm-5.4').length, 2)
  gate2.resolve([{ id: 'glm-5.4', label: 'GLM 5.4', default: true, reasoningEfforts: ['low', 'medium', 'high', 'default'] }])
  await p3
  gate1.resolve([{ id: 'glm-5.4', label: 'GLM 5.4', default: true, reasoningEfforts: ['stale-only'] }])
  await Promise.all([p1, p2])

  const mergedGlm = harnessesHookMod.modelsOf(harnessesHookMod.getHarnessProbeSnapshot(), 'opencode').models.find((m) => m.id === 'glm-5.4')
  assert.deepEqual(mergedGlm.reasoningEfforts, ['low', 'medium', 'high', 'default'])

  // 已经 ready 后再次调用非 force 不重复请求
  await harnessesHookMod.ensureModelOptions('opencode', 'glm-5.4')
  assert.equal(optionCalls.filter((c) => c.model === 'glm-5.4').length, 2)

  // 失败不伪造选项
  await harnessesHookMod.ensureModelOptions('opencode', 'qwen-3')
  const snapAfterFail = harnessesHookMod.getHarnessProbeSnapshot()
  const qwenKey = harnessesHookMod.modelOptionKey('opencode', 'qwen-3')
  assert.equal(snapAfterFail.modelOptionStates[qwenKey], 'failed')
  assert.match(snapAfterFail.modelOptionErrors[qwenKey], /options endpoint failed/)
  assert.equal(harnessesHookMod.modelsOf(snapAfterFail, 'opencode').models.find((m) => m.id === 'qwen-3').reasoningEfforts, undefined)

  // 单项重探：带 harnessId=codex，仅重拉 codex 模型，不破坏 opencode 缓存
  modelCalls.length = 0
  await harnessesHookMod.refreshHarness('codex')
  assert.deepEqual(listCalls.at(-1), { refresh: true, harnessId: 'codex' })
  assert.deepEqual(modelCalls, ['codex'])
  assert.equal(harnessesHookMod.modelsOf(harnessesHookMod.getHarnessProbeSnapshot(), 'opencode').models.length, 2)
})

test('统一解析器：失效模型不可静默替换，readOnlyPlan=false 标记禁用 ask，未知品牌使用中性图标', () => {
  const probe = {
    access: 'available',
    listState: 'ready',
    cachedAt: '2026-12-25T10:00:00Z',
    note: null,
    harnesses: [
      {
        id: 'opencode',
        name: 'OpenCode',
        kind: 'acp',
        status: 'available',
        version: '2.6.4',
        note: null,
        capabilities: { streaming: 'token', cancel: 'graceful', resume: true, tools: true, reasoning: true, readOnlyPlan: false },
      },
      {
        id: 'mystery-cli',
        name: 'Mystery Engine',
        kind: 'cli',
        status: 'available',
        version: '0.1.0',
        note: null,
        capabilities: { streaming: 'commit', cancel: 'process', resume: false, tools: true, reasoning: false },
      },
    ],
    modelsByHarness: {
      opencode: [{ id: 'glm-5.4', label: 'GLM 5.4', default: true, reasoningEfforts: ['low', 'medium', 'high', 'default'] }],
      'mystery-cli': [{ id: 'm-1', label: 'Mystery 1', default: true, reasoningEfforts: [] }],
    },
    modelStates: { opencode: 'ready', 'mystery-cli': 'ready' },
  }

  // 有效选择 + 折叠文案 + readOnlyPlan=false
  const ok = selectionModelMod.resolveEngineSelection(probe, { harness: 'opencode', model: 'glm-5.4', reasoningEffort: 'high' })
  assert.equal(ok.modelInvalid, false)
  assert.equal(ok.requestModel, 'glm-5.4')
  assert.equal(ok.effectiveEffort, 'high')
  assert.equal(ok.readOnlyPlan, false)
  assert.match(ok.readOnlyPlanReason, /不支持只读/)
  assert.equal(selectionModelMod.formatSelectionSummary(ok), 'OpenCode · GLM 5.4 · 高')
  assert.equal(selectionModelMod.formatSelectionSummary(ok, { compact: true }), 'GLM 5.4 · 高')

  // 失效模型保留原值并阻断提交，不静默替换成 glm-5.4
  const pending = { ...probe, modelsByHarness: { opencode: [{ id: 'glm-5.4', label: 'GLM 5.4', default: true }] } }
  const chosen = { harness: 'opencode', model: 'glm-5.4', reasoningEffort: 'high' }
  assert.match(selectionModelMod.resolveEngineSelection(pending, chosen).blockReason, /正在确认/)
  assert.match(selectionModelMod.resolveEngineSelection({ ...probe, stale: true }, chosen).blockReason, /过期/)
  assert.match(selectionModelMod.resolveEngineSelection(probe, { ...chosen, reasoningEffort: 'max' }).blockReason, /不支持/)
  assert.match(selectionModelMod.resolveEngineSelection({ ...probe, modelStates: { opencode: 'failed' } }, chosen).blockReason, /目录不可用/)
  assert.equal(ok.blockReason, null)

  const invalid = selectionModelMod.resolveEngineSelection(probe, { harness: 'opencode', model: 'removed-model', reasoningEffort: 'high' })
  assert.equal(invalid.modelInvalid, true)
  assert.equal(invalid.modelId, 'removed-model')
  assert.equal(invalid.requestModel, undefined)
  assert.ok(invalid.blockReason)
  assert.equal(invalid.submission.model, undefined)

  // 不支持的强度被清空；未知品牌使用中性图标
  const unknown = selectionModelMod.resolveEngineSelection(probe, { harness: 'mystery-cli', model: 'm-1', reasoningEffort: 'max' })
  assert.equal(unknown.brand.isKnownBrand, false)
  assert.equal(unknown.brand.icon, harnessesModelMod.NEUTRAL_HARNESS_ICON)
  assert.equal(unknown.effectiveEffort, undefined)
  assert.equal(unknown.readOnlyPlan, true)
  const composerList = selectionModelMod.toComposerHarnesses(probe)
  assert.equal(composerList.find((h) => h.id === 'mystery-cli').iconUrl, harnessesModelMod.NEUTRAL_HARNESS_ICON)
})

test('Bot 与工作台守卫：拒绝失效模型提交及 readOnlyPlan=false 时的 ask 模式', async () => {
  const opencodeNoAsk = {
    id: 'opencode',
    name: 'OpenCode',
    kind: 'acp',
    status: 'available',
    version: '2.6.4',
    note: null,
    capabilities: { streaming: 'token', cancel: 'graceful', resume: true, tools: true, reasoning: true, readOnlyPlan: false },
  }

  harnessesHookMod.resetHarnessProbeCache()
  let createSessionCalls = 0
  apiMod.installStudioHttpApi({
    system: { capabilities: async () => ({ agent: { status: 'available' } }) },
    harnesses: {
      list: async () => ({ items: [opencodeNoAsk], cachedAt: '2026-12-25T10:00:00Z' }),
      models: async () => [{ id: 'glm-5.4', label: 'GLM 5.4', default: true }],
      options: async () => ({ items: [] }),
    },
    chat: {
      createSession: async () => { createSessionCalls += 1; return { id: 's-1' } },
      sendMessage: async () => ({ id: 'm-1' }),
    },
  })
  await harnessesHookMod.refreshHarnesses(true)

  const snap = harnessesHookMod.getHarnessProbeSnapshot()
  const botInvalidView = botEngineMod.engineViewOf(
    snap,
    { harness: 'opencode', model: 'deleted-model' },
    { harness: 'opencode', model: 'glm-5.4' },
  )
  assert.equal(botInvalidView.followsGlobal, false)
  assert.equal(botInvalidView.modelInvalid, true)
  assert.equal(botInvalidView.modelLabel, 'deleted-model')
  assert.equal(botInvalidView.readOnlyPlan, false)

  const baseBot = {
    id: 'bot-guard',
    name: '测试 Bot',
    description: '',
    icon: 'bot',
    tone: 0,
    greeting: '',
    ideas: [],
    stage: 'plan',
    deliverable: '脚本',
    threads: {},
    templateId: null,
    inputs: [{ key: 'topic', label: '主题', kind: 'text', required: true }],
    instruction: '{{topic}}',
    engine: { harness: 'opencode', model: 'deleted-model' },
    skill: 'auto',
    outputMode: 'draft',
    projectId: 'p-1',
    createdAt: '2026-12-25T00:00:00Z',
    updatedAt: '2026-12-25T00:00:00Z',
  }

  // Bot 固定模型失效：拒绝发送，不建会话
  await assert.rejects(
    () => botRunnerMod.sendToBot({ bot: baseBot, projectId: 'p-1', mode: 'brief', values: { topic: '咖啡' } }),
    /不在.*目录中|失效/,
  )
  // Bot ask 模式 + readOnlyPlan=false：拒绝发送，不建会话
  await assert.rejects(
    () => botRunnerMod.sendToBot({
      bot: { ...baseBot, engine: { harness: 'opencode', model: 'glm-5.4' }, outputMode: 'ask' },
      projectId: 'p-1',
      mode: 'brief',
      values: { topic: '咖啡' },
    }),
    /不支持只读/,
  )
  assert.equal(createSessionCalls, 0)

  // 工作台 executeWorkbenchSubmit：readOnlyPlan=false 时阻断 ask，engineBlockReason 时阻断提交
  let capturedError = ''
  const askBlocked = await workbenchSubmitMod.executeWorkbenchSubmit({
    projectId: 'p-1',
    boundSessionId: 's-1',
    currentSession: { id: 's-1', origin: 'server' },
    sessionDraft: { draft: { text: '问个问题', intentAction: 'query', targetSnapshot: null } },
    references: [],
    setRealModifyError: (msg) => { capturedError = msg },
    readOnlyPlan: false,
    readOnlyPlanReason: 'OpenCode 暂不支持只读模式（只讨论 / ask）',
    submissionEngine: { harness: 'opencode', model: 'glm-5.4' },
  }, '问个问题')
  assert.equal(askBlocked, false)
  assert.match(capturedError, /不支持只读/)

  capturedError = ''
  const invalidBlocked = await workbenchSubmitMod.executeWorkbenchSubmit({
    projectId: 'p-1',
    boundSessionId: 's-1',
    currentSession: { id: 's-1', origin: 'server' },
    sessionDraft: { draft: { text: '改一下字幕', intentAction: 'modify', targetSnapshot: null } },
    references: [],
    setRealModifyError: (msg) => { capturedError = msg },
    engineBlockReason: '已选模型「old-m」不在 OpenCode 当前目录中，请重新选择。',
    submissionEngine: { harness: 'opencode' },
  }, '改一下字幕')
  assert.equal(invalidBlocked, false)
  assert.match(capturedError, /old-m/)
})

test('结构卫生：无硬编码 deepseek 状态栏、无静态白名单、首页无假强度/假上下文', () => {
  assert.doesNotMatch(src('features/workbench/components/BottomTray.tsx'), /availabilityOf\([^,]+,\s*'deepseek'\)/)
  assert.doesNotMatch(src('features/project/components/ProjectBar.tsx'), /availabilityOf\([^,]+,\s*'deepseek'\)/)
  assert.doesNotMatch(src('features/harness/hooks/useHarnessSelection.ts'), /\['deepseek',\s*'dsh-sdk',\s*'codex',\s*'claude'\]/)
  const homeComposer = src('features/home/components/HomeComposer.tsx') + src('features/home/components/HomeEnginePicker.tsx')
  assert.doesNotMatch(homeComposer, /最大上下文/)
  assert.doesNotMatch(homeComposer, /\[\['off', '关闭'\], \['standard', '标准'\], \['enhanced', '增强'\]\]/)
})

test('并行单项重测只合并目标，失败的目录可查看但不能提交', async () => {
  harnessesHookMod.resetHarnessProbeCache()
  const ids = ['opencode', 'codex']
  const late = Promise.withResolvers()
  let fail = false
  apiMod.installStudioHttpApi({
    system: { capabilities: async () => ({ agent: { status: 'available' } }) },
    harnesses: {
      list: async ({ harnessId }) => {
        if (fail) throw new Error('offline')
        return { items: ids.map(id => ({ id, name: id, status: 'available', kind: id === 'opencode' ? 'acp' : 'headless',
          version: harnessId === id ? 'new' : 'old', capabilities: { readOnlyPlan: false } })) }
      },
      models: async id => {
        if (id === 'opencode' && harnessesHookMod.getHarnessProbeSnapshot().probingHarnesses?.opencode) return late.promise
        return [{ id: id + '-model', default: true }]
      },
      options: async () => [{ id: 'wrong', reasoningEfforts: ['high'] }],
    },
  })
  await harnessesHookMod.refreshHarnesses(true)
  const first = harnessesHookMod.refreshHarness('opencode')
  const queued = harnessesHookMod.waitForHarnessList(new AbortController().signal, 'opencode')
  await harnessesHookMod.refreshHarness('codex')
  late.resolve([{ id: 'verified', default: true }])
  await first
  assert.equal((await queued).modelsByHarness.opencode[0].id, 'verified')
  const snap = harnessesHookMod.getHarnessProbeSnapshot
  assert.deepEqual(snap().harnesses.map(h => h.version), ['new', 'new'])
  assert.deepEqual(snap().modelStates, { opencode: 'ready', codex: 'ready' })
  await harnessesHookMod.ensureModelOptions('opencode', 'verified')
  assert.equal(snap().modelOptionStates[harnessesHookMod.modelOptionKey('opencode', 'verified')], 'failed')
  fail = true
  await harnessesHookMod.refreshHarness('opencode')
  assert.equal(snap().modelsByHarness.opencode[0].id, 'verified')
  assert.match(selectionModelMod.resolveEngineSelection(snap(), { harness: 'opencode' }).blockReason, /过期/)
  assert.equal(harnessesHookMod.availabilityOf(snap(), 'codex').state, 'available')
})

test('发送预检等待冷目录，并拒绝刷新中或刷新失败的旧 ACP 强度', async () => {
  harnessesHookMod.resetHarnessProbeCache()
  const catalog = Promise.withResolvers()
  const optionsRefresh = Promise.withResolvers()
  const model = { id: 'glm-5.4', label: 'GLM 5.4', default: true }
  const chosen = { harness: 'opencode', model: model.id, reasoningEffort: 'high' }
  let optionsCalls = 0
  apiMod.installStudioHttpApi({
    system: { capabilities: async () => ({ agent: { status: 'available' } }) },
    harnesses: {
      list: async () => ({ items: [{ id: chosen.harness, kind: 'acp', status: 'available' }] }),
      models: () => catalog.promise,
      options: async () => ++optionsCalls === 1 ? [{ ...model, reasoningEfforts: ['high'] }] : optionsRefresh.promise,
    },
  })

  const preparing = selectionModelMod.prepareEngineSelection(chosen)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(optionsCalls, 0)
  catalog.resolve([model])
  const ready = await preparing
  assert.equal(ready.blockReason, null)
  assert.deepEqual(ready.submission, chosen)
  assert.equal(optionsCalls, 1)

  const refreshing = harnessesHookMod.ensureModelOptions(chosen.harness, model.id, { force: true })
  const loading = selectionModelMod.resolveEngineSelection(harnessesHookMod.getHarnessProbeSnapshot(), chosen)
  assert.deepEqual(loading.availableEfforts, [])
  assert.ok(loading.blockReason)
  assert.equal(loading.effortInvalid, false)
  assert.match(selectionModelMod.formatSelectionSummary(loading), /待确认/)
  const checking = selectionModelMod.prepareEngineSelection(chosen)
  optionsRefresh.reject(new Error('options unavailable'))
  const [blocked] = await Promise.all([checking, refreshing])
  assert.match(blocked.blockReason, /options unavailable/)
  assert.equal(blocked.effortInvalid, false)
  assert.equal(blocked.submission.reasoningEffort, undefined)
  assert.equal(blocked.requestedEffort, 'high')
})

test('DSH、Codex、Claude 仅按本引擎目录提交，清单以外的强度保留并阻断', async () => {
  const ids = ['dsh-sdk', 'codex', 'claude']
  harnessesHookMod.resetHarnessProbeCache()
  let optionsCalls = 0
  apiMod.installStudioHttpApi({
    system: { capabilities: async () => ({ agent: { status: 'unavailable' } }) },
    harnesses: {
      list: async () => ({ items: ids.map(id => ({ id, name: id, status: 'available', kind: id === 'dsh-sdk' ? 'sdk' : 'headless' })) }),
      models: async id => [
        { id: 'shared', default: true, reasoningEfforts: [id === 'dsh-sdk' ? 'max' : 'medium'] },
        { id: 'unknown-efforts' }, { id: 'no-efforts', reasoningEfforts: [] },
      ],
      options: async () => { optionsCalls++; return [] },
    },
  })
  for (const harness of ids) {
    const selection = { harness, model: 'shared', reasoningEffort: harness === 'dsh-sdk' ? 'max' : 'medium' }
    const result = await selectionModelMod.prepareEngineSelection(selection)
    assert.equal(result.blockReason, null)
    assert.deepEqual(result.submission, selection)
    const missing = await selectionModelMod.prepareEngineSelection({ ...selection, model: 'unknown-efforts' })
    assert.equal(missing.effortKnown, false)
    assert.match(missing.blockReason, /无法确认/)
    const empty = await selectionModelMod.prepareEngineSelection({ ...selection, model: 'no-efforts' })
    assert.equal(empty.effortKnown, true)
    assert.match(empty.blockReason, /不支持/)
    const invalid = await selectionModelMod.prepareEngineSelection({ ...selection, reasoningEffort: 'retired' })
    assert.equal(invalid.requestedEffort, 'retired')
    assert.equal(invalid.effortInvalid, true)
    assert.match(selectionModelMod.formatSelectionSummary(invalid), /强度失效/)
    assert.equal(invalid.submission.reasoningEffort, undefined)
    assert.match(invalid.blockReason, /重新选择/)
  }
  assert.equal(optionsCalls, 0)
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
  assert.equal(new Set(efforts.map(harnessesModelMod.formatEffortLabel)).size, efforts.length)
})

test('取消只撤回本次发送，参数读取仍能服务其他视图', async () => {
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  let calls = 0
  harnessesHookMod.resetHarnessProbeCache()
  apiMod.installStudioHttpApi({
    system: { capabilities: async () => ({}) },
    harnesses: {
      list: async () => ({ items: [{ id: 'opencode', kind: 'acp', status: 'available' }] }),
      models: async () => [{ id: 'provider/model' }],
      options: async () => { calls++; started.resolve(); return gate.promise },
    },
  })
  const selection = { harness: 'opencode', model: 'provider/model', reasoningEffort: 'high' }
  const controller = new AbortController()
  const cancelled = selectionModelMod.prepareEngineSelection(selection, controller.signal)
  await started.promise
  const pending = selectionModelMod.prepareEngineSelection(selection)
  controller.abort()
  assert.equal(await cancelled, null)
  gate.resolve([{ id: selection.model, reasoningEfforts: ['high'] }])
  assert.deepEqual((await pending).submission, selection)
  assert.equal(calls, 1)
})

test('服务暂不可用时保留目录，过期模型和演示引擎不可提交，压缩错误保留原码', async () => {
  const { ApiError, userMessageForError } = await server.ssrLoadModule('/src/api/errors.ts')
  const prevReady = {
    access: 'available', harnesses: [{ id: 'codex', status: 'available' }],
    cachedAt: null, modelsByHarness: { codex: [{ id: 'm' }] },
  }
  for (const [code, status] of [['agent_unavailable', 503], ['capability_unavailable', 502], ['capability_unavailable', 422]]) {
    const { probe } = harnessesHookMod.mergeHarnessProbeResult({
      prevReady, currentModels: prevReady.modelsByHarness,
      accessResult: { status: 'fulfilled', value: { agent: { status: 'available' } } },
      listResult: { status: 'rejected', reason: ApiError.fromResponse(status, { error: { code, message: '暂停服务' } }, null) },
    })
    assert.equal(probe.stale, true)
    assert.equal(probe.modelsByHarness.codex[0].id, 'm')
    assert.equal(selectionModelMod.toComposerHarnesses(probe)[0].available, false)
    assert.equal(selectionModelMod.toComposerHarnesses({ ...probe, stale: false, access: 'demo' })[0].available, false)
  }
  const conflict = ApiError.fromResponse(409, { error: { code: 'compact_unsupported', message: '' } }, null)
  assert.equal(conflict.code, 'compact_unsupported')
  assert.match(userMessageForError(conflict), /不支持手动压缩/)
})

test('模型检索可组合品牌、探测名称、服务商 ID 与标签，结果不跨引擎串项', () => {
  const { filterHarnessModels, resolveHarnessBrand } = harnessesModelMod
  const models = [{ id: 'studio/glm', label: '智谱 GLM' }, { id: 'other/glm', label: 'GLM' }]
  const search = query => filterHarnessModels(models, resolveHarnessBrand('opencode'), '本地服务', query)
  assert.deepEqual(search('  OPENCODE  智谱  studio/ ').models, [models[0]])
  assert.deepEqual(search('本地服务 OTHER').models, [models[1]])
  assert.deepEqual(search('glm').models, models)
  assert.deepEqual(search('codex glm').models, [])
  assert.deepEqual(search('studio other').models, [])
  assert.equal(search('open').harnessHit, true)
  assert.equal(search(' ').models, models)
  assert.equal(models.length, 2)
})
