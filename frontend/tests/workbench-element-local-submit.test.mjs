/**
 * 工作台「声明式元素编辑 + 局部修改提交」定向回归。
 *
 * - directorWorkflowDispatch：局部修改不再跳过技能绑定同步；显式选技能时同步失败（如 409 project_busy）不阻断提交；
 * - useWorkbenchSubmit：整片与局部修改统一同步技能绑定；截帧时尚未建会话（sessionId: null）不再误报「来自其他会话」；
 * - useElementInspector：声明读取中不闪「没有可编辑的元素」、工作稿有未出片改动时提前拦截、
 *   冲突后「重新读取」先回最新画面再刷新版本、应用修改用同步锁防同帧双发；
 * - WorkbenchTopBar / MonitorStageEmpty：消费 renderBlockedReason（只改禁用态与文案，不增减按钮）。
 *
 * 与仓库既有测试同一做法：可注入依赖的函数直接跑；Hook 的渲染期结果用 SSR 探针真实执行，
 * 只能跑在 React 里的接线用源码断言。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, beforeEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { fakeStudio, installBrowserGlobals, spy, startViteForModules, stateSpy } from './support/fake-studio.mjs'

installBrowserGlobals()

const read = (rel) => readFileSync(new URL(`../src/features/workbench/${rel}`, import.meta.url), 'utf8')
const DIRTY_BLOCK = '工作稿有未出片改动，请先生成新版本再直接修改画面文字'

let server, api, dispatchMod, submitMod, inspectorMod, skillChoice, WorkbenchTopBar, TooltipProvider, MonitorStageEmpty

before(async () => {
  server = await startViteForModules()
  api = await server.ssrLoadModule('/src/api/index.ts')
  dispatchMod = await server.ssrLoadModule('/src/features/workbench/services/directorWorkflowDispatch.ts')
  submitMod = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useWorkbenchSubmit.ts')
  inspectorMod = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useElementInspector.ts')
  skillChoice = await server.ssrLoadModule('/src/features/skills/model/skillChoice.ts')
  WorkbenchTopBar = (await server.ssrLoadModule('/src/features/workbench/components/WorkbenchTopBar.tsx')).WorkbenchTopBar
  TooltipProvider = (await server.ssrLoadModule('/src/shared/ui/tooltip.tsx')).TooltipProvider
  MonitorStageEmpty = (await server.ssrLoadModule('/src/features/workbench/components/MonitorStageEmpty.tsx')).MonitorStageEmpty
})

after(async () => {
  api?.installStudioHttpApi(null)
  await server?.close()
})

beforeEach(() => {
  localStorage.clear()
  skillChoice.resetSkillState()
  api.installStudioHttpApi(null)
})

/* ------------------------------------------------------------------ */
/* directorWorkflowDispatch：技能绑定同步                              */
/* ------------------------------------------------------------------ */

function dispatchDeps(over = {}) {
  return {
    deps: {
      getBinding: spy(async () => null),
      syncBySkill: spy(async () => ({ workflowId: 'wf-1', workflowName: '技能工作流', skillId: 'skill-x', name: 'X', source: '', commitSha: '', skillPath: '', packageId: '', boundAt: '' })),
      refreshSkill: spy(async () => {}),
      ...over,
    },
  }
}

test('dispatchToMultiStepWorkflow：不再按 hasLocalTarget 提前返回，任何提交都会同步显式选中的技能', async () => {
  const src = read('services/directorWorkflowDispatch.ts')
  assert.doesNotMatch(src, /hasLocalTarget/, '局部修改不再有跳过同步的快捷出口')

  const { deps } = dispatchDeps()
  const result = await dispatchMod.dispatchToMultiStepWorkflow({ projectId: 'p1', text: '把这一帧调亮', skillChoice: 'skill-x', deps })
  assert.deepEqual(deps.syncBySkill.calls, [['p1', 'skill-x']], '显式选了技能就同步到项目绑定')
  assert.deepEqual(result, { routed: false, workflow: { id: 'wf-1', revision: 1, nodeId: 'skill', runId: result.workflow.runId } })
  assert.equal(deps.refreshSkill.calls.length, 1)
})

test('dispatchToMultiStepWorkflow：显式选技能但同步失败（409 project_busy）不抛错、不阻断，只标记同步失败', async () => {
  const { deps } = dispatchDeps({
    syncBySkill: spy(async () => { throw new Error('project_busy') }),
  })
  const result = await dispatchMod.dispatchToMultiStepWorkflow({ projectId: 'p1', text: '把这一帧调亮', skillChoice: 'skill-x', deps })
  assert.deepEqual(result, { routed: false, bindingSyncFailed: true }, '同步失败后仍给出可继续提交的结果')
  assert.equal(deps.refreshSkill.calls.length, 0, '没同步成功就不去刷新技能缓存')

  // 已绑定同一可用技能时直接复用，不再发同步请求
  const same = { workflowId: 'wf-1', workflowName: '技能工作流', skillId: 'skill-x' }
  const reused = dispatchDeps({ getBinding: spy(async () => same) })
  assert.equal((await dispatchMod.dispatchToMultiStepWorkflow({ projectId: 'p1', skillChoice: 'skill-x', deps: reused.deps })).workflow.id, 'wf-1')
  assert.equal(reused.deps.syncBySkill.calls.length, 0)

  // 未改下拉且项目没有技能绑定：照旧直接放行，不建假工作流
  const empty = dispatchDeps()
  assert.deepEqual(await dispatchMod.dispatchToMultiStepWorkflow({ projectId: 'p1', skillChoice: 'inherit', deps: empty.deps }), { routed: false })
  assert.equal(empty.deps.syncBySkill.calls.length, 0)
})

/* ------------------------------------------------------------------ */
/* useWorkbenchSubmit：局部修改同步技能绑定；未绑定会话的截帧放行重试    */
/* ------------------------------------------------------------------ */

const source = { projectId: 'p1', visualId: 'scene:3', revision: 3, file: '/v3.mp4', media: 'video' }
const frameRef = { id: 'preview:scene:3:film:1000:', role: 'target', kind: 'preview', source, timeSeconds: 1, label: '成片 v3 · 0:01.0' }

function submitArgs(over = {}) {
  const submitRealModify = spy(async () => true)
  const submitTimeSpan = spy(async () => true)
  const args = {
    adjustPendingConfirm: false,
    aiModifyTargetCapability: { allowed: true },
    boundSessionId: 'sOwn',
    capturedPreview: { current: null },
    chat: { appendMessage: spy(), addUserMessage: spy(), setMessageTaskId: spy() },
    currentProjectRef: { id: 'project:p1', role: 'target', kind: 'project', projectId: 'p1', label: '整片' },
    currentSession: { id: 'sOwn' },
    holdQueue: false,
    isLiveTask: () => false,
    pendingSubmits: [],
    projectId: 'p1',
    range: { active: false, span: null, reset: spy() },
    references: [],
    sessionDraft: { draft: { text: '改这帧', attachments: [], targetSnapshot: null, intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
    setConstraints: stateSpy({}),
    setHoldQueue: stateSpy(false),
    setLoopSpan: stateSpy(false),
    setNotice: stateSpy(''),
    setPendingSubmits: stateSpy([]),
    setPreviewLocation: stateSpy(null),
    setRealModifyError: stateSpy(''),
    setReferences: stateSpy([]),
    setScope: stateSpy('project'),
    spanModifyCapability: { allowed: true },
    submissionEngine: { model: 'm1', harness: 'h1' },
    submitRealModify,
    submitTimeSpan,
    targetEpochRef: { current: 1 },
    targetEvaluation: { status: 'none' },
    tasks: { active: null, cancel: spy() },
    threads: null,
    ...over,
  }
  return { args, submitRealModify, submitTimeSpan }
}

function localSnapshot(references, extra = {}) {
  return { version: 3, versionSeries: 'scene', versionConfirmed: true, scope: 'selection', references, pinned: true, intentAction: 'modify', ...extra }
}

test('useWorkbenchSubmit：截帧局部修改同样把会话里选的技能同步到项目工作流绑定', async () => {
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  skillChoice.setSkillChoice('sOwn', 'skill-x')
  const { args, submitRealModify } = submitArgs({
    sessionDraft: { draft: { text: '改这帧', attachments: [], targetSnapshot: localSnapshot([frameRef]), intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
    targetEvaluation: { status: 'valid_frame', target: frameRef, image: 'data:image/jpeg;base64,AAA' },
  })
  assert.equal(await submitMod.executeWorkbenchSubmit(args, '把这一帧调亮'), true)
  const bySkill = studio.called('http.post').find(([, url]) => String(url).endsWith('/by-skill'))
  assert.ok(bySkill, '局部修改不再跳过 by-skill 同步，否则下一次会弹回旧技能')
  assert.deepEqual(bySkill[2], { skillId: 'skill-x' })
  assert.equal(submitRealModify.calls.length, 1, '画面修改照常交给真实修改链')
})

test('useWorkbenchSubmit：技能绑定同步失败（409 project_busy）不拦截任何一种修改，也不写错误提示', async () => {
  const studio = fakeStudio()
  const basePost = studio.client.http.post
  const syncAttempts = []
  studio.client.http.post = async (path, body, options) => {
    if (String(path).endsWith('/by-skill')) { syncAttempts.push(body); throw new Error('project_busy') }
    return basePost(path, body, options)
  }
  api.installStudioHttpApi(studio.client)
  skillChoice.setSkillChoice('sOwn', 'skill-x')

  // 截帧
  const frame = submitArgs({
    sessionDraft: { draft: { text: '改这帧', attachments: [], targetSnapshot: localSnapshot([frameRef]), pinned: true, intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
    targetEvaluation: { status: 'valid_frame', target: frameRef, image: 'data:image/jpeg;base64,AAA' },
  })
  assert.equal(await submitMod.executeWorkbenchSubmit(frame.args, '把这一帧调亮'), true)
  assert.equal(frame.submitRealModify.calls.length, 1)
  assert.equal(frame.args.setRealModifyError.value, '')

  // 时间段
  const spanRef = { ...frameRef, id: 'preview:scene:3:1:3', endTimeSeconds: 3, label: '成片 v3 · 0:01.0–0:03.0' }
  const span = submitArgs({
    sessionDraft: { draft: { text: '改这一段', attachments: [], targetSnapshot: localSnapshot([spanRef], { rangeSpan: { start: 1, end: 3 } }), intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
    targetEvaluation: { status: 'valid_span', span: { start: 1, end: 3 } },
  })
  assert.equal(await submitMod.executeWorkbenchSubmit(span.args, '改这一段'), true)
  assert.deepEqual(span.submitTimeSpan.calls, [[{ start: 1, end: 3 }, '改这一段']])

  // 整片：以前同步失败会直接报错拦下，现在继续提交
  const whole = submitArgs()
  assert.equal(await submitMod.executeWorkbenchSubmit(whole.args, '整片调暖色'), true)
  assert.equal(whole.submitRealModify.calls.length, 1, '同步失败不得阻断整片修改')

  assert.equal(syncAttempts.length, 3, '三种修改都尝试过同步')
  assert.equal(whole.args.setRealModifyError.value, '', '同步失败不是这次修改的错，不写进修改错误')
})

test('useWorkbenchSubmit：整片与局部修改之外（只读讨论）不同步技能绑定', async () => {
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  skillChoice.setSkillChoice('sOwn', 'skill-x')
  const { args } = submitArgs({ sessionDraft: { draft: { text: '问问看', attachments: [], targetSnapshot: null, intentAction: 'query', updatedAt: Date.now() }, updateDraft: spy() } })
  args.threads = {
    sendMessage: spy(async () => ({ id: 'u-ask' })),
    loadMessages: spy(async () => {}),
  }
  await submitMod.executeWorkbenchSubmit(args, '问问看')
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(studio.called('http.post').filter(([, url]) => String(url).endsWith('/by-skill')).length, 0, '只读讨论不改项目技能绑定')
})

test('useWorkbenchSubmit：截帧时尚未建会话（sessionId: null）不算来自其他会话，放行重试', async () => {
  const local = (captured) => submitArgs({
    capturedPreview: { current: captured },
    sessionDraft: { draft: { text: '改这帧', attachments: [], targetSnapshot: localSnapshot([frameRef]), intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
    targetEvaluation: { status: 'valid_frame', target: frameRef, image: 'data:image/jpeg;base64,AAA' },
  })
  const fresh = local({ id: frameRef.id, image: 'data:image/jpeg;base64,AAA', sessionId: null, targetEpoch: 1 })
  assert.equal(await submitMod.executeWorkbenchSubmit(fresh.args, '把这一帧调亮'), true)
  assert.equal(fresh.submitRealModify.calls.length, 1, '未绑定会话的截帧可以重试')
  assert.equal(fresh.args.setRealModifyError.value, '')

  // 截帧后项目才建了会话：同样视为未绑定会话，放行
  const later = local({ id: frameRef.id, image: 'data:image/jpeg;base64,AAA', sessionId: null, targetEpoch: 1 })
  later.args.boundSessionId = null
  later.args.currentSession = null
  assert.equal(await submitMod.executeWorkbenchSubmit(later.args, '把这一帧调亮'), true)
  assert.equal(later.submitRealModify.calls.length, 1)

  // 真正来自别的会话的截帧仍然拦下
  const other = local({ id: frameRef.id, image: 'data:image/jpeg;base64,AAA', sessionId: 'sA', targetEpoch: 1 })
  assert.equal(await submitMod.executeWorkbenchSubmit(other.args, '把这一帧调亮'), false)
  assert.match(other.args.setRealModifyError.value, /其他会话/)
  assert.equal(other.submitRealModify.calls.length, 0)
})

/* ------------------------------------------------------------------ */
/* useElementInspector：拦截原因、重新读取、应用修改防重入            */
/* ------------------------------------------------------------------ */

/** 用 SSR 探针真实执行一次 Hook 的渲染期逻辑（不跑 effect，声明停在读取中）。 */
function captureInspector(over = {}) {
  const visual = { id: 'scene:3', origin: 'scene', revision: 3, media: 'video', tierLabel: '场景版本 v3', file: '/v3.mp4' }
  const order = []
  let result
  const args = {
    projectId: 'p1',
    viewedPreview: visual,
    sceneVersions: { versions: [{ version: 3, artifactPath: '/v3.mp4' }], refresh: spy(async () => { order.push('refresh') }) },
    previewMediaRef: { current: null },
    stageRef: { current: null },
    mediaElement: null,
    fps: 30,
    busy: false,
    setNotice: spy(),
    showLatest: spy(() => { order.push('showLatest') }),
    annotation: { key: 'k', hasTarget: false, canAppend: false, add: () => false },
    ...over,
  }
  function Probe() {
    result = inspectorMod.useElementInspector(args)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return { result, order, args }
}

test('useElementInspector：元素声明读取中不闪「这个版本没有可直接编辑的元素」', () => {
  const loading = captureInspector()
  assert.equal(loading.result.metaState, 'loading')
  assert.equal(loading.result.editBlocked, '', '读取中没有结论，不能先说「没有可编辑的元素」')

  // 读完确实没有声明时，这句话才出现
  assert.equal(inspectorMod.editBlockReason({ declared: false, unavailable: '', isLatest: true, busy: false, metaState: 'unavailable', worktreeDirty: false }), '这个版本没有可直接编辑的元素')
  assert.equal(inspectorMod.editBlockReason({ declared: false, unavailable: '这个版本没有保存源码快照，不能直接编辑', isLatest: true, busy: false, metaState: 'unavailable', worktreeDirty: false }), '这个版本没有保存源码快照，不能直接编辑')
})

test('useElementInspector：工作稿有未出片改动时提前说明原因，不再提交一次必然 409 的修改', () => {
  const { result } = captureInspector({ worktreeDirty: true })
  assert.equal(result.editBlocked, DIRTY_BLOCK)

  const reason = inspectorMod.editBlockReason
  // 与声明是否读到、是否最新版本、是否有任务都无关：工作稿没出片时先说这一条
  for (const patch of [
    { declared: true, isLatest: true, busy: false, metaState: 'ready' },
    { declared: true, isLatest: false, busy: false, metaState: 'ready' },
    { declared: true, isLatest: true, busy: true, metaState: 'ready' },
    { declared: false, isLatest: true, busy: false, metaState: 'loading' },
  ]) {
    assert.equal(reason({ unavailable: '', worktreeDirty: true, ...patch }), DIRTY_BLOCK)
  }
  // 原有的拦截原因保持不变
  assert.equal(reason({ declared: true, unavailable: '', isLatest: false, busy: false, metaState: 'ready', worktreeDirty: false }), '这是历史版本，只能在最新版本上直接修改')
  assert.equal(reason({ declared: true, unavailable: '', isLatest: true, busy: true, metaState: 'ready', worktreeDirty: false }), '有任务正在进行，完成后再修改')
  assert.equal(reason({ declared: true, unavailable: '', isLatest: true, busy: false, metaState: 'ready', worktreeDirty: false }), '')
})

test('useElementInspector：冲突后点「重新读取」先回到最新画面、收起小窗，再刷新版本列表', async () => {
  const { result, order } = captureInspector()
  result.reload()
  // showLatest 同步执行，版本列表的刷新在它之后发起
  assert.deepEqual(order.slice(), ['showLatest', 'refresh'])
  await new Promise((r) => setTimeout(r, 0))

  // close() 夹在两者之间（源码顺序）：先收起小窗再刷新，刷新完不会停在历史版本的小窗上
  assert.match(read('hooks/stage/useElementInspector.ts'), /const reload = \(\) => \{\s*setFailure\(null\)\s*showLatest\(\)\s*close\(\)\s*setReread\(/)
})

test('useElementInspector：「重新读取」只在仍停在最新版本且未被切走时重读声明', () => {
  const stays = inspectorMod.staysOnSameLatest
  const origin = { previewId: 'scene:3', version: 3 }
  // 冲突是别的原因（如 project_busy）：刷新后还是同一版、仍是最新 → 重读这一版的声明
  assert.equal(stays(origin, { previewId: 'scene:3', version: 3, isLatest: true }), true)
  // 别处已经出了新版本，画面已跟到 v4：版本号变了，声明随 metaKey 自动重读，不必再递增
  assert.equal(stays(origin, { previewId: 'scene:4', version: 4, isLatest: true }), false)
  // 刷新后同一版已不是最新：不重读历史版本
  assert.equal(stays(origin, { previewId: 'scene:3', version: 3, isLatest: false }), false)
  // 用户在刷新期间切到别的画面
  assert.equal(stays(origin, { previewId: 'clip:1', version: 3, isLatest: true }), false)
  assert.match(read('hooks/stage/useElementInspector.ts'), /if \(staysOnSameLatest\(reread, \{ previewId: viewedPreview\?\.id, version, isLatest \}\)\) setReloadTick/)
})

test('useElementInspector：「应用修改」用同步锁挡住同一帧的 Ctrl+Enter + 点击双发', async () => {
  const lock = inspectorMod.createApplyLock()
  assert.equal(lock.tryEnter(), true, '第一次占用')
  assert.equal(lock.tryEnter(), false, '状态还没重新渲染，第二次就被同步挡下')
  lock.leave()
  assert.equal(lock.tryEnter(), true, '结束后可以再次提交')
  lock.leave()

  const src = read('hooks/stage/useElementInspector.ts')
  assert.match(src, /const applyLock = useRef\(createApplyLock\(\)\)/, '锁放在 ref 里，不随重新渲染重置')
  assert.match(src, /if \(!applyLock\.current\.tryEnter\(\)\) return false[\s\S]*?try \{[\s\S]*?\} finally \{\s*applyLock\.current\.leave\(\)/, '成功、失败都释放锁')
  const guard = src.match(/const applyText = async [^\n]*\n\s*([^\n]*)/)[1]
  assert.match(guard, /editBlocked/, '拦截原因仍然生效')
  assert.doesNotMatch(guard, /saving \|\|/, '不再依赖异步更新的 saving 状态防重入')
})

/* ------------------------------------------------------------------ */
/* renderBlockedReason：提取与消费                                      */
/* ------------------------------------------------------------------ */

const binding = { workflowId: 'wf-1', workflowName: '技能工作流', skillId: 'skill-x', integrationRevision: 2 }

test('skillRenderBlockReason：步骤没走完时给出后端的原因，没有原因时用统一说明；可出片或身份对不上时不拦', () => {
  const reason = dispatchMod.skillRenderBlockReason
  const state = (patch) => ({ projectId: 'p1', workflowId: 'wf-1', skillId: 'skill-x', integrationRevision: 2, revision: 5, activeRequestId: null, steps: [], canRender: false, ...patch })
  assert.equal(reason(state({ renderReadyReason: '还差「配乐」这一步' }), binding), '还差「配乐」这一步')
  assert.equal(reason(state({ renderReadyReason: null }), binding), '当前工作流步骤尚未全部完成，暂不能直接出片')
  assert.equal(reason(state({ canRender: true, renderReadyReason: '不该出现' }), binding), null, '可以出片就不拦')
  assert.equal(reason(state({}), null), null, '项目没有绑定技能工作流')
  assert.equal(reason(null, binding), null, '还没读到状态')
  // 状态属于另一份工作流 / 另一版接入说明：可能是切换前留下的旧状态，不采信
  assert.equal(reason(state({ workflowId: 'wf-old' }), binding), null)
  assert.equal(reason(state({ skillId: 'skill-y' }), binding), null)
  assert.equal(reason(state({ integrationRevision: 1 }), binding), null)
  assert.equal(reason(state({}), { ...binding, integrationRevision: null }), null)
})

const visual = {
  id: 'scene:1', name: '第一版', tierLabel: '版本 v1', tier: 'final', media: 'video',
  file: '/renders/v1.mp4', runId: '', artifactId: 'renders/v1.mp4', workflowId: '',
  createdAt: '', artifactKind: 'render', stale: false, revision: 1, origin: 'scene',
}
const baseTopBar = {
  viewedPreview: visual,
  deliverableLead: visual,
  availableVisuals: [visual],
  comparison: null,
  comparablePair: null,
  live: { on: false, available: false, status: 'off', message: '', onChange() {} },
  onStartCompare() {},
  onCloseCompare() {},
  onSelectVisual() {},
  onOpenVersionHistory() {},
  canExport: true,
  onExport() {},
  timelineFps: 30,
  mediaElement: null,
  onResetLayout() {},
}
const BLOCK_REASON = '还差「配乐」这一步'
const renderBar = (extra = {}) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(WorkbenchTopBar, { ...baseTopBar, ...extra })))
const renderButton = (html) => {
  const at = html.indexOf('wb-topbar-primary-btn')
  assert.ok(at > 0, '工作稿有未出片改动时应显示「生成新版」按钮')
  return html.slice(html.lastIndexOf('<button', at), html.indexOf('>', at) + 1)
}
const countButtons = (html) => (html.match(/<button/g) ?? []).length
/* 只看按钮自身的 disabled 属性：样式类名里本来就有 `disabled:pointer-events-none` 之类，裸匹配 disabled 会误命中 */
const isDisabled = (tag) => /\sdisabled=""/.test(tag)

test('WorkbenchTopBar：工作流步骤没走完时出片按钮禁用，并在状态说明里给出原因；按钮数量不变', () => {
  const draft = { dirty: true, busy: false, onRender() {} }
  const plain = renderBar({ draft })
  const blocked = renderBar({ draft: { ...draft, renderBlockedReason: BLOCK_REASON } })

  assert.equal(isDisabled(renderButton(plain)), false)
  assert.equal(isDisabled(renderButton(blocked)), true, '原因非空时出片按钮禁用')
  assert.doesNotMatch(plain, /还差「配乐」这一步/)
  assert.match(blocked, new RegExp(BLOCK_REASON), '原因在既有状态说明里透出')
  assert.equal(countButtons(blocked), countButtons(plain), '不增减顶栏按钮')

  // 没有原因或原因为空：与原来一致
  assert.equal(isDisabled(renderButton(renderBar({ draft: { ...draft, renderBlockedReason: null } }))), false)
  assert.doesNotMatch(renderBar({ draft: { ...draft, renderBlockedReason: '  ' } }), /暂不能直接出片/)
})

test('WorkbenchTopBar：出片进行中等更紧急的状态优先显示；可出片时不受影响', () => {
  const html = renderBar({ draft: { dirty: true, busy: false, rendering: true, onRender() {}, renderBlockedReason: BLOCK_REASON } })
  assert.match(html, /正在出片…/)
  assert.doesNotMatch(html, /还差「配乐」这一步/, '出片中的状态优先于不能出片的原因')
})

test('WorkbenchTopBar：技能已交付成片而工程还出不了片时，引导去「更多」登记技能成片', () => {
  const draft = { dirty: true, busy: false, onRender() {}, renderBlockedReason: BLOCK_REASON }
  const skillFilms = { items: [{ path: 'mv-r1.mp4' }], busy: false, onRegister() {} }
  const guided = renderBar({ draft, skillFilms, filmProject: { ready: false } })
  assert.match(guided, new RegExp(`${BLOCK_REASON} · 技能已生成成片，可在「更多」里登记为版本`))
  // 「更多」菜单收起时菜单项不在文档里，这里只核对登记入口仍在源码里（引导指向的就是它）
  assert.match(read('components/WorkbenchTopBar.tsx'), /<MoreMenuLabel [^>]*label="登记技能成片为版本"/, '「更多」菜单里本来就有登记入口，这里只是指路')

  assert.doesNotMatch(renderBar({ draft, skillFilms, filmProject: { ready: true } }), /「更多」里登记/, '工程可渲染时不需要绕道技能成片')
  assert.doesNotMatch(renderBar({ draft, skillFilms: null, filmProject: { ready: false } }), /「更多」里登记/, '没有技能成片可登记时不引导')
  assert.match(renderBar({ draft, skillFilms: null, filmProject: { ready: false } }), new RegExp(BLOCK_REASON), '不引导时仍然说明原因')
})

test('MonitorStageEmpty：实时预览失败且工作流步骤没走完时，「直接生成成片」禁用并附上原因', () => {
  const props = {
    projectName: '测试项目',
    stage: { visuals: [], hasRun: false, lastRunStatus: 'none', requestOnly: false },
    livePreviewFailure: { title: '实时预览启动失败', detail: '端口占用', note: '工作稿已保留', hasFilm: false, dirty: true },
    onReconnectLive() {},
    onRealRender() {},
  }
  const renderButtonOf = (html) => {
    const at = html.indexOf('直接生成成片')
    assert.ok(at > 0)
    return html.slice(html.lastIndexOf('<button', at), html.indexOf('>', at) + 1)
  }
  const allowed = renderToStaticMarkup(createElement(MonitorStageEmpty, props))
  assert.equal(isDisabled(renderButtonOf(allowed)), false)
  assert.doesNotMatch(allowed, /还差「配乐」这一步/)

  const blocked = renderToStaticMarkup(createElement(MonitorStageEmpty, { ...props, renderBlockedReason: BLOCK_REASON }))
  assert.equal(isDisabled(renderButtonOf(blocked)), true, '步骤没走完时不能直接出片')
  assert.match(blocked, /端口占用 · 工作稿已保留 · 还差「配乐」这一步/, '原因接在原有说明之后')
  assert.equal((blocked.match(/<button/g) ?? []).length, (allowed.match(/<button/g) ?? []).length, '不增减按钮')

  // 没有预览失败时，常规空态也会展示工作流阻塞原因，避免用户找不到无法出片的原因
  const idle = renderToStaticMarkup(createElement(MonitorStageEmpty, { ...props, livePreviewFailure: null, renderBlockedReason: BLOCK_REASON }))
  assert.match(idle, /还差「配乐」这一步/)
})

test('Workbench：只对绑定了可用技能工作流的项目读取步骤状态，并把原因、dirty 与工作流入口接到对应位置', () => {
  const wb = read('Workbench.tsx')
  assert.match(wb, /worktreeDirty: Boolean\(live\.worktree\?\.dirty\)/, '工作稿是否有未出片改动传给元素编辑')
  assert.match(wb, /const skillWorkflowBound = Boolean\(workflowBinding && \(workflowBinding\.available === false \|\| workflowBinding\.integrationRevision != null\)\)/, '不可用绑定也进入阻塞状态读取')
  assert.match(wb, /if \(!skillWorkflowBound \|\| operationRunning\) return/, '未绑定（或制作进行中）时不发请求')
  assert.match(wb, /getSkillWorkflow\(projectId\)[\s\S]*?\}, \[projectId, skillWorkflowBound, runsTick, operationRunning, workflowBinding, appliedTaskId\]\)/, '随运行记录刷新、制作结束和成员任务采用重新读取')
  assert.doesNotMatch(wb, /skillWorkflow\/(run|skip)/, '只读：不触发步骤运行')
  assert.match(wb, /const renderBlockedReason = skillWorkflowUnavailableReason[\s\S]*?skillRenderBlockReason\(skillWorkflow, workflowBinding\)/)
  assert.match(wb, /renderBlockedReason=\{renderBlockedReason\}/, '原因交给监看器')
  assert.match(read('components/stage/WorkbenchMonitor.tsx'), /renderBlockedReason\?: string \| null/, '监看器声明该属性')
  assert.match(wb, /onOpenWorkflow \? \(\) => onOpenWorkflow\(\{ projectId \}\) : \(\) => onNavigate\('methods'\)/, '查看流程时按当前项目重读绑定，不传旧进度中的工作流 ID')
})
