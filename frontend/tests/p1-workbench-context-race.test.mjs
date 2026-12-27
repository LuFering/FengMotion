/**
 * Phase 1 · Batch P1-B 回归：工作台上下文绑定、会话隔离与提交安全。
 *
 * 覆盖缺陷编号：
 * - #05 按 (projectId, sessionId) 隔离未发送上传引用（中途切会话 / 晚到完成 / 切回恢复）
 * - #06 截帧单调上下文守卫（sessionId + targetEpoch，切会话 / 切目标 / 清空目标丢弃过期帧）
 * - #07 防止异步恢复冲掉局部目标并静默降级为整片 submitRealModify
 * - #08 跨刷新保留轨道片段身份（clipId / trackId / label / version / sourceHash）并核验清单
 * - #09 首页慢上传期间用户改写输入时取消自动发送覆盖，保护新文本 B
 * - #14 全片修改重试客户端去重与稳定 per-attempt clientRequestId（新轮次同文仍允许）
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { after, before, beforeEach, test } from 'node:test'
import { fakeStudio, installBrowserGlobals, spy, startViteForModules, stateSpy } from './support/fake-studio.mjs'

installBrowserGlobals()

let server
let api
let reviewCtx
let uploadsMod
let frameCaptureMod
let projectRenderMod
let timeRangeMod
let targetEvalMod
let workbenchSubmitMod
let realModifyMod
let filmCorrectionMod
let workflowCtxMod
let draftStoreMod
let draftPersistMod
let homeAutoSendMod
let homeTransfer

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

before(async () => {
  server = await startViteForModules()
  api = await server.ssrLoadModule('/src/api/index.ts')
  reviewCtx = await server.ssrLoadModule('/src/features/workbench/hooks/review/useReviewContext.ts')
  uploadsMod = await server.ssrLoadModule('/src/features/workbench/hooks/rightpanel/useWorkbenchUploads.ts')
  frameCaptureMod = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useFrameCapture.ts')
  projectRenderMod = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useProjectRender.ts')
  timeRangeMod = await server.ssrLoadModule('/src/features/workbench/hooks/modify-target/useTimeRangeTarget.ts')
  targetEvalMod = await server.ssrLoadModule('/src/features/workbench/services/workbenchTargetEvaluator.ts')
  workbenchSubmitMod = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useWorkbenchSubmit.ts')
  realModifyMod = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useRealModify.ts')
  filmCorrectionMod = await server.ssrLoadModule('/src/features/workbench/services/submitFilmCorrection.ts')
  workflowCtxMod = await server.ssrLoadModule('/src/api/workflowContext.ts')
  draftStoreMod = await server.ssrLoadModule('/src/features/chat/model/draft/draftStore.ts')
  draftPersistMod = await server.ssrLoadModule('/src/features/chat/model/draft/draftPersistence.ts')
  homeAutoSendMod = await server.ssrLoadModule('/src/features/chat/model/homeAutoSend.ts')
  homeTransfer = await server.ssrLoadModule('/src/features/workbench/model/homeTransfer.ts')
})

after(async () => {
  api?.installStudioHttpApi(null)
  await server?.close()
})

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  reviewCtx.resetScopedUploadsForTest()
  filmCorrectionMod.clearFullFilmCorrectionStateForTest()
})

function makeRealModifyArgs(over = {}) {
  let userSeq = 0
  return {
    buildRequest: (prompt, kind, constraints) => ({ kind, prompt, scope: 'project', sceneIds: [], references: [], constraints }),
    capturedPreview: { current: null },
    chat: { appendMessage: spy(), removeMessage: spy() },
    constraints: { preserveCamera: false, preserveCaptions: false, limitToSelection: false, reuseExistingComponents: false },
    correctionAttempt: { current: null },
    currentSceneState: null,
    ensureBoundSession: spy(async () => ({ sessionId: 'sA' })),
    filmProject: { ready: true },
    focusFeedback: spy(),
    pendingSubmissionRef: { current: null },
    previewDuration: 10,
    previewMediaRef: { current: null },
    projectId: 'p1',
    projectVersionLead: null,
    realModifyBusy: false,
    realRenderBusy: false,
    refreshCurrentScene: spy(async () => {}),
    remoteCreationBusy: false,
    rereadRuns: spy(),
    review: { addCorrection: spy(), brief: { original: '' }, keepNotes: '', record: spy() },
    sceneVersions: { refresh: spy(async () => {}) },
    setAgentReply: stateSpy(''),
    setAwaitingActive: stateSpy(false),
    setBottomTab: stateSpy('changes'),
    setComparison: stateSpy(null),
    setCurrentSceneState: stateSpy(null),
    setExecutionPhase: stateSpy(''),
    setNotice: stateSpy(''),
    setPendingPlayback: stateSpy(null),
    setRealModifyBusy: stateSpy(false),
    setRealModifyError: stateSpy(''),
    setSelectedArtifactId: stateSpy(null),
    setSelectedVisual: spy(),
    setSourceCreationBusy: stateSpy(false),
    setUnsavedReplies: stateSpy([]),
    setUsedResources: stateSpy([]),
    sourceOperation: { current: false },
    submissionEngine: { model: 'm1', harness: 'h1' },
    tasks: {
      currentScene: spy(async () => ({ scene: { initialized: true, version: 3 } })),
      startModify: spy(async () => ({ taskId: 't1' })),
    },
    threads: {
      sendMessage: spy(async (_sid, _text, opts) => ({ id: opts?.role === 'assistant' ? 'ai-1' : `u-${++userSeq}` })),
      appendExtraMessage: spy(),
    },
    updatePendingSubmission: spy(),
    viewedPreview: null,
    ...over,
  }
}

/* ------------------------------------------------------------------ */
/* #05 Session-scoped unsent upload references                        */
/* ------------------------------------------------------------------ */

test('#05 上传中途切到会话 B：晚到完成只落回会话 A，不泄漏给 B，切回 A 恢复', async () => {
  const uploadDeferred = deferred()
  let activeSession = 'sA'
  let pendingA = 0
  const notices = []

  const fakeFile = { name: 'hero.png', type: 'image/png' }
  const uploadPromise = uploadsMod.runScopedUploadBatch({
    items: [{ file: fakeFile, purpose: 'visual' }],
    existingUploadCount: 0,
    pendingForScope: 0,
    originScope: { projectId: 'p1', sessionId: 'sA' },
    isScopeStillActive: () => activeSession === 'sA',
    uploadAttachment: () => uploadDeferred.promise,
    onPendingDelta: (d) => { pendingA += d },
    onAdd: (refs, scope) => {
      reviewCtx.addScopedUploadReferences(scope.projectId, scope.sessionId, refs)
    },
    onNotice: (msg) => notices.push(msg),
  })

  await tick()
  assert.equal(pendingA, 1, '上传进行中 pending 计数为 1')

  // 用户在上传完成前切到会话 B
  activeSession = 'sB'
  uploadDeferred.resolve({ fileId: 'file-a1', mimeType: 'image/png' })
  const res = await uploadPromise

  assert.equal(res.ok, 1)
  assert.equal(pendingA, 0, '上传结束后 pending 归零')
  assert.equal(reviewCtx.getScopedUploadReferences('p1', 'sB').length, 0, '会话 B 绝不收到 A 的附件')
  assert.equal(reviewCtx.getScopedUploadReferences('p1', 'sA').length, 1, '切回 A 恢复 A 的附件')
  assert.equal(reviewCtx.getScopedUploadReferences('p1', 'sA')[0].id, 'upload:file-a1')
  assert.equal(reviewCtx.getScopedUploadReferences('p2', 'sA').length, 0, '不同项目同会话 ID 也严格隔离')
})

test('#05 submitFilmCorrection 按 (projectId, sessionId) 过滤跨会话上传并在成功后仅消费本会话附件', async () => {
  const uploadA = { id: 'upload:file-a', role: 'context', kind: 'upload', fileId: 'file-a', name: 'a.png', purpose: 'visual', label: 'a.png · 用于画面' }
  const uploadB = { id: 'upload:file-b', role: 'context', kind: 'upload', fileId: 'file-b', name: 'b.png', purpose: 'visual', label: 'b.png · 用于画面' }
  reviewCtx.addScopedUploadReferences('p1', 'sA', [uploadA])
  reviewCtx.addScopedUploadReferences('p1', 'sB', [uploadB])

  const storedA = reviewCtx.getScopedUploadReferences('p1', 'sA')
  const storedB = reviewCtx.getScopedUploadReferences('p1', 'sB')

  // 即使 buildRequest 意外混入了会话 A 的上传引用，会话 B 提交时必须滤掉 A 的附件
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  const argsB = makeRealModifyArgs({
    ensureBoundSession: spy(async () => ({ sessionId: 'sB' })),
    buildRequest: (prompt, kind, constraints) => ({
      kind,
      prompt,
      scope: 'project',
      sceneIds: [],
      references: [...storedA, ...storedB],
      constraints,
    }),
  })
  assert.equal(await realModifyMod.useRealModify(argsB).submitRealModify('按 B 的参考图改'), true)

  const postedBody = studio.called('http.post')[0][2]
  const sentIds = (postedBody.references ?? []).map((r) => r.id)
  assert.deepEqual(sentIds, ['upload:file-b'], '会话 B 的请求只能包含 B 的上传附件，绝不泄漏 A')
  assert.equal(reviewCtx.getScopedUploadReferences('p1', 'sB').length, 0, 'B 发送成功后消费 B 的未发附件')
  assert.equal(reviewCtx.getScopedUploadReferences('p1', 'sA').length, 1, 'A 的未发附件保持完好')
})

/* ------------------------------------------------------------------ */
/* #06 Monotonic context guard on frame capture                       */
/* ------------------------------------------------------------------ */

test('#06 截帧途中切会话：过期截帧被丢弃，不覆盖会话 B 的时间段或目标', async () => {
  const captureDeferred = deferred()
  let state = { projectId: 'p1', sessionId: 'sA', visualId: 'scene:3', mode: 'live', targetEpoch: 1 }
  let applied = null
  let staleCalled = false

  const running = frameCaptureMod.runGuardedFrameCapture({
    readToken: () => ({ ...state }),
    capture: () => captureDeferred.promise,
    onApply: (res, token) => { applied = { res, token } },
    onStale: () => { staleCalled = true },
  })

  // 截帧尚未完成时切换到会话 B（同时 targetEpoch 递增）
  state = { ...state, sessionId: 'sB', targetEpoch: 2 }
  captureDeferred.resolve({ kind: 'frame', source: 'live', atMs: 1200, frameWidth: 1920, frameHeight: 1080, image: 'data:image/jpeg;base64,AAA' })

  const out = await running
  assert.equal(out, null)
  assert.equal(applied, null, '过期截帧不得写回')
  assert.equal(staleCalled, true)
})

test('#06 同会话内截帧途中切换目标或清空目标（targetEpoch 递增）：过期截帧同样丢弃', async () => {
  const captureDeferred = deferred()
  let targetEpoch = 4
  const token = () => ({ projectId: 'p1', sessionId: 'sA', visualId: 'scene:3', mode: 'film', targetEpoch })
  let applied = false

  const running = frameCaptureMod.runGuardedFrameCapture({
    readToken: token,
    capture: () => captureDeferred.promise,
    onApply: () => { applied = true },
  })

  // 用户在截帧完成前拖选了新时间段或点了清除目标，targetEpoch 递增
  targetEpoch += 1
  captureDeferred.resolve({ kind: 'frame', source: 'film', atMs: 500, frameWidth: 1920, frameHeight: 1080, image: 'data:image/jpeg;base64,BBB' })

  assert.equal(await running, null)
  assert.equal(applied, false, 'targetEpoch 变化后不得覆盖用户新选的目标')
})

test('#06 未切换会话且 targetEpoch 未变：截帧正常落地', async () => {
  const token = { projectId: 'p1', sessionId: 'sA', visualId: 'scene:3', mode: 'film', targetEpoch: 7 }
  let appliedToken = null
  const result = await frameCaptureMod.runGuardedFrameCapture({
    readToken: () => token,
    capture: async () => ({ kind: 'frame', source: 'film', atMs: 800, frameWidth: 1920, frameHeight: 1080, image: 'data:image/jpeg;base64,CCC' }),
    onApply: (_res, tok) => { appliedToken = tok },
  })
  assert.ok(result)
  assert.deepEqual(appliedToken, token)
})

/* ------------------------------------------------------------------ */
/* #07 Prevent async restore from clearing local target -> full-film  */
/* ------------------------------------------------------------------ */

test('#07 shouldRestoreSavedReferences：按激活会话、referencesEdited 与局部目标快照严格守卫', () => {
  const savedA = { sessionId: 'sA', references: [{ id: 'asset:1', role: 'context', kind: 'asset', assetId: '1', label: '素材1' }] }
  assert.equal(projectRenderMod.shouldRestoreSavedReferences({ saved: savedA, boundSessionId: 'sB', referencesEdited: false, hasLocalTargetSnapshot: false }), false, '不同会话不得覆盖引用')
  assert.equal(projectRenderMod.shouldRestoreSavedReferences({ saved: { sessionId: null, references: savedA.references }, boundSessionId: 'sA', referencesEdited: false, hasLocalTargetSnapshot: false }), false, '缺少 sessionId 不得盲目恢复')
  assert.equal(projectRenderMod.shouldRestoreSavedReferences({ saved: savedA, boundSessionId: 'sA', referencesEdited: true, hasLocalTargetSnapshot: false }), false, '已本地选目标/改引用时不得覆盖')
  assert.equal(projectRenderMod.shouldRestoreSavedReferences({ saved: savedA, boundSessionId: 'sA', referencesEdited: false, hasLocalTargetSnapshot: true }), false, '草稿已有局部目标快照时不得覆盖')
  assert.equal(projectRenderMod.shouldRestoreSavedReferences({ saved: { sessionId: 'sA', references: [] }, boundSessionId: 'sA', referencesEdited: false, hasLocalTargetSnapshot: false }), false, '空数组不得冲掉当前引用')
  assert.equal(projectRenderMod.shouldRestoreSavedReferences({ saved: savedA, boundSessionId: 'sA', referencesEdited: false, hasLocalTargetSnapshot: false }), true, '同会话且未编辑且非空才允许恢复')
})

test('#07 草稿含局部目标快照但匹配引用缺失时阻断提交，绝不静默降级为整片修改；显式整片正常放行', async () => {
  const visual = { id: 'scene:3', origin: 'scene', revision: 3, media: 'video', tierLabel: '场景版本 v3', file: '/v3.mp4' }
  const localSnap = {
    version: 3,
    versionSeries: 'scene',
    versionConfirmed: true,
    scope: 'selection',
    rangeSpan: { start: 1, end: 3 },
    bbox: null,
    label: '场景版本 v3 · 0:01.0–0:03.0',
    references: [{ id: 'preview:scene:3:1:3', role: 'target', kind: 'preview', source: { projectId: 'p1', visualId: 'scene:3', revision: 3, file: '/v3.mp4', media: 'video' }, timeSeconds: 1, endTimeSeconds: 3, label: '0:01.0–0:03.0' }],
    pinned: true,
    intentAction: 'modify',
  }

  // 1. 评估器：references 里目标引用丢失 → 返回 unsupported_target，绝不返回 none
  const evaluated = targetEvalMod.evaluateExecutableLocalTarget(
    [],
    visual,
    null,
    10,
    null,
    { projectId: 'p1', snapshot: localSnap },
  )
  assert.equal(evaluated.status, 'unsupported_target')
  assert.match(evaluated.reason, /重新.*选择/)

  // 2. 提交层：即使上游传入 status:'none'，检测到局部目标快照也必须拦截，不能调 submitRealModify
  const submitRealModify = spy(async () => true)
  const setRealModifyError = stateSpy('')
  const baseSubmitArgs = {
    adjustPendingConfirm: false,
    aiModifyTargetCapability: { allowed: true },
    boundSessionId: 'sA',
    capturedPreview: { current: null },
    chat: { appendMessage: spy(), addUserMessage: spy(), setMessageTaskId: spy() },
    currentProjectRef: { id: 'project:p1', role: 'target', kind: 'project', projectId: 'p1', label: '整片' },
    currentSession: { id: 'sA' },
    holdQueue: false,
    isLiveTask: () => false,
    pendingSubmits: [],
    projectId: 'p1',
    range: { active: false, span: null, reset: spy() },
    references: [],
    sessionDraft: { draft: { text: '改亮一点', attachments: [], targetSnapshot: localSnap, intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
    setConstraints: stateSpy({ preserveCamera: false, preserveCaptions: false, limitToSelection: false, reuseExistingComponents: false }),
    setHoldQueue: stateSpy(false),
    setLoopSpan: stateSpy(false),
    setNotice: stateSpy(''),
    setPendingSubmits: stateSpy([]),
    setPreviewLocation: stateSpy(null),
    setRealModifyError,
    setReferences: stateSpy([]),
    setScope: stateSpy('project'),
    spanModifyCapability: { allowed: true },
    startNow: spy(),
    submissionEngine: { model: 'm1', harness: 'h1' },
    submitRealModify,
    submitTimeSpan: spy(async () => true),
    targetEvaluation: { status: 'none' },
    tasks: { active: null, cancel: spy() },
    threads: null,
  }
  const blockedOk = await workbenchSubmitMod.executeWorkbenchSubmit(baseSubmitArgs, '把这段改亮')
  assert.equal(blockedOk, false)
  assert.equal(submitRealModify.calls.length, 0, '缺失局部目标引用时绝不静默降级为整片修改')
  assert.match(setRealModifyError.value, /重新.*选择/)

  // 2b. #06 跨会话 capturedPreview 拦截：capturedPreview 标记来自 sA，当前在 sB 提交时拦下
  const frameRef = { id: 'preview:scene:3:film:1000:', role: 'target', kind: 'preview', source: { projectId: 'p1', visualId: 'scene:3', revision: 3, file: '/v3.mp4', media: 'video' }, timeSeconds: 1, label: 'v3 · 0:01.0' }
  const crossSessionErr = stateSpy('')
  const crossSessionOk = await workbenchSubmitMod.executeWorkbenchSubmit({
    ...baseSubmitArgs,
    boundSessionId: 'sB',
    currentSession: { id: 'sB' },
    capturedPreview: { current: { id: frameRef.id, image: 'data:image/jpeg;base64,AAA', sessionId: 'sA', targetEpoch: 1 } },
    sessionDraft: { draft: { text: '改这帧', attachments: [], targetSnapshot: { ...localSnap, rangeSpan: null, references: [frameRef] }, intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
    targetEvaluation: { status: 'valid_frame', target: frameRef, image: 'data:image/jpeg;base64,AAA' },
    setRealModifyError: crossSessionErr,
  }, '改这帧')
  assert.equal(crossSessionOk, false)
  assert.match(crossSessionErr.value, /其他会话/)
  assert.equal(submitRealModify.calls.length, 0)

  // 3. 显式整片（targetSnapshot: null）照常提交整片修改
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  const fullOk = await workbenchSubmitMod.executeWorkbenchSubmit({
    ...baseSubmitArgs,
    sessionDraft: { draft: { text: '整片调暖色', attachments: [], targetSnapshot: null, intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
  }, '整片调暖色')
  assert.equal(fullOk, true)
  assert.equal(submitRealModify.calls.length, 1, '显式整片选择正常放行')
})

/* ------------------------------------------------------------------ */
/* #08 Preserve clip/track/version identity across reload             */
/* ------------------------------------------------------------------ */

test('#08 轨道片段身份跨持久化重载保留 clip: 引用并核验轨道、片段与 sourceHash', () => {
  const visual = { id: 'scene:3', origin: 'scene', revision: 3, media: 'video', tierLabel: '场景版本 v3', file: '/v3.mp4' }
  const source = { projectId: 'p1', visualId: 'scene:3', origin: 'scene', revision: 3, file: '/v3.mp4', media: 'video' }
  const clipId = targetEvalMod.buildClipTargetId('scene:3', 'track-title', 'clip-hero')
  const clipLabel = '场景版本 v3 · 标题轨 · 主标题 · 00:01.0–00:04.0'

  const draftBeforeReload = {
    text: '把主标题放大',
    attachments: [],
    targetSnapshot: {
      version: 3,
      versionSeries: 'scene',
      versionConfirmed: true,
      scope: 'selection',
      rangeSpan: { start: 1, end: 4 },
      bbox: null,
      label: clipLabel,
      previewImage: null,
      references: [{
        id: clipId,
        role: 'target',
        kind: 'preview',
        source,
        timeSeconds: 1,
        endTimeSeconds: 4,
        label: clipLabel,
        clipIdentity: {
          clipId: 'clip-hero',
          trackId: 'track-title',
          trackName: '标题轨',
          clipName: '主标题',
          clipLabel,
          visualId: 'scene:3',
          version: 3,
          sourceHash: 'hash-v3-abc',
        },
      }],
      pinned: true,
      intentAction: 'modify',
    },
    intentAction: 'modify',
    continuationScopeMode: null,
    pendingSubmission: null,
    updatedAt: Date.now(),
  }

  // 模拟落盘到 localStorage 后重新加载
  draftPersistMod.persistDraft('p1:sA', draftBeforeReload)
  const reloaded = draftPersistMod.loadPersistedDraft('p1:sA')
  assert.ok(reloaded?.targetSnapshot)

  const identity = targetEvalMod.extractSavedClipIdentity(reloaded.targetSnapshot)
  assert.equal(identity?.clipId, 'clip-hero')
  assert.equal(identity?.trackId, 'track-title')
  assert.equal(identity?.clipLabel, clipLabel)
  assert.equal(identity?.sourceHash, 'hash-v3-abc')

  const matchingManifest = {
    sourceHash: 'hash-v3-abc',
    tracks: [{ id: 'track-title', name: '标题轨', clips: [{ id: 'clip-hero', name: '主标题', start: 1, duration: 3 }] }],
  }

  // 1. 轨道与指纹匹配：重建 clip: 引用，不退化为 preview:
  const restoredPlan = timeRangeMod.planDraftTargetRestore({
    snapshot: reloaded.targetSnapshot,
    projectId: 'p1',
    viewedPreview: visual,
    previewSource: () => source,
    previewDuration: 10,
    timelineManifest: matchingManifest,
    manifestStatus: 'ready',
    sourceHash: 'hash-v3-abc',
  })
  assert.equal(restoredPlan.kind, 'restore')
  assert.equal(restoredPlan.reference.id, clipId, '必须还原 clip: 引用 ID，不得退化为 preview:')
  assert.equal(restoredPlan.reference.label, clipLabel)

  const validEval = targetEvalMod.evaluateExecutableLocalTarget(
    [restoredPlan.reference],
    visual,
    null,
    10,
    matchingManifest,
    { projectId: 'p1', snapshot: reloaded.targetSnapshot, sourceHash: 'hash-v3-abc' },
  )
  assert.equal(validEval.status, 'valid_span')
  assert.deepEqual(validEval.span, { start: 1, end: 4 })

  // 2. 轨道/片段已删除：恢复与评估均拦截作废
  const missingClipManifest = {
    sourceHash: 'hash-v3-abc',
    tracks: [{ id: 'track-title', name: '标题轨', clips: [{ id: 'clip-other', name: '副标题', start: 5, duration: 2 }] }],
  }
  const invalidMissing = timeRangeMod.planDraftTargetRestore({
    snapshot: reloaded.targetSnapshot,
    projectId: 'p1',
    viewedPreview: visual,
    previewSource: () => source,
    previewDuration: 10,
    timelineManifest: missingClipManifest,
    manifestStatus: 'ready',
    sourceHash: 'hash-v3-abc',
  })
  assert.equal(invalidMissing.kind, 'invalidate')

  // 3. sourceHash 变化：评估器拦截作废
  const staleHashEval = targetEvalMod.evaluateExecutableLocalTarget(
    [restoredPlan.reference],
    visual,
    null,
    10,
    { ...matchingManifest, sourceHash: 'hash-v3-changed' },
    { projectId: 'p1', snapshot: reloaded.targetSnapshot, sourceHash: 'hash-v3-changed' },
  )
  assert.equal(staleHashEval.status, 'unsupported_target')
  assert.match(staleHashEval.reason, /指纹|重新选择/)

  // 4. 手动拖选的普通 preview: 时间段不受影响，正常恢复并提交
  const manualRef = { id: 'preview:scene:3:2:5', role: 'target', kind: 'preview', source, timeSeconds: 2, endTimeSeconds: 5, label: '场景版本 v3 · 0:02.0–0:05.0' }
  const manualSnap = { ...draftBeforeReload.targetSnapshot, rangeSpan: { start: 2, end: 5 }, label: manualRef.label, references: [manualRef] }
  const manualEval = targetEvalMod.evaluateExecutableLocalTarget([manualRef], visual, null, 10, null, { projectId: 'p1', snapshot: manualSnap })
  assert.equal(manualEval.status, 'valid_span')
  assert.deepEqual(manualEval.span, { start: 2, end: 5 })
})

/* ------------------------------------------------------------------ */
/* #09 Home auto-send must not wipe new user edits during slow upload */
/* ------------------------------------------------------------------ */

test('#09 首页慢上传期间用户改写输入为文本 B：取消自动发送，绝不清空或覆盖文本 B', () => {
  draftStoreMod.clearSessionDraft('p1', 'sHome1')
  // 首页交接写入提示 A 并记录基线版本
  draftStoreMod.setSessionDraft('p1', 'sHome1', { text: '提示 A：做片头', intentAction: 'modify' })
  const baselineVersion = draftStoreMod.currentFieldVersions('p1', 'sHome1').text
  const pending = {
    sessionId: 'sHome1',
    text: '提示 A：做片头',
    baselineText: '提示 A：做片头',
    baselineTextVersion: baselineVersion,
    expectedIds: ['upload:slow-1'],
  }

  // 慢上传期间，用户在工作台输入新文本 B
  draftStoreMod.noteDraftInput('p1', 'sHome1')
  draftStoreMod.setSessionDraft('p1', 'sHome1', { text: '提示 B：改成赛博朋克风格' })

  // 上传此时才完成：自动发送判定必须返回 cancel，清草稿守卫必须拒绝清空
  const decision = homeTransfer.decideWorkbenchHomeAutoSend({
    pending,
    projectId: 'p1',
    activeSessionId: 'sHome1',
    cancelled: false,
    uploadBusy: false,
    engineeringBusy: false,
    replyStreamActive: false,
    stopping: false,
    references: [{ id: 'upload:slow-1', role: 'context', kind: 'upload', fileId: 'slow-1', label: 'slow.png' }],
  })
  assert.equal(decision, 'cancel')

  const cleared = draftStoreMod.clearDraftForAutoSendIfUnedited(
    'p1',
    'sHome1',
    { text: pending.baselineText, textVersion: pending.baselineTextVersion },
    { keepTargetSnapshot: true },
  )
  assert.equal(cleared, false, '用户改写后禁止清空草稿')
  assert.equal(draftStoreMod.getSessionDraft('p1', 'sHome1').text, '提示 B：改成赛博朋克风格', '新文本 B 完整保留')

  // 若提示 A 失败回调晚到，也不得用 A 覆盖用户的新文本 B
  const restored = draftStoreMod.restoreDraftTextIfUnedited('p1', 'sHome1', '提示 A：做片头', baselineVersion)
  assert.equal(restored, false)
  assert.equal(draftStoreMod.getSessionDraft('p1', 'sHome1').text, '提示 B：改成赛博朋克风格')
})

test('#09 未编辑的首页交接正常自动发送一次；失败可恢复原文重试', () => {
  draftStoreMod.clearSessionDraft('p1', 'sHome2')
  draftStoreMod.setSessionDraft('p1', 'sHome2', { text: '提示 A：原样发送', intentAction: 'modify' })
  const baselineVersion = draftStoreMod.currentFieldVersions('p1', 'sHome2').text
  const pending = {
    sessionId: 'sHome2',
    text: '提示 A：原样发送',
    baselineText: '提示 A：原样发送',
    baselineTextVersion: baselineVersion,
    expectedIds: ['upload:ok-1'],
  }

  const decision = homeTransfer.decideWorkbenchHomeAutoSend({
    pending,
    projectId: 'p1',
    activeSessionId: 'sHome2',
    cancelled: false,
    uploadBusy: false,
    engineeringBusy: false,
    replyStreamActive: false,
    stopping: false,
    references: [{ id: 'upload:ok-1', role: 'context', kind: 'upload', fileId: 'ok-1', label: 'ok.png' }],
  })
  assert.equal(decision, 'send')

  const gate = homeAutoSendMod.createHomeAutoSendGate()
  assert.equal(gate.claim('sHome2'), true, '首次自动发送放行')
  assert.equal(gate.claim('sHome2'), false, '同一会话只自动发送一次')

  const cleared = draftStoreMod.clearDraftForAutoSendIfUnedited(
    'p1',
    'sHome2',
    { text: pending.baselineText, textVersion: pending.baselineTextVersion },
    { keepTargetSnapshot: true },
  )
  assert.equal(cleared, true)
  assert.equal(draftStoreMod.getSessionDraft('p1', 'sHome2').text, '')

  // 若提交失败且用户未继续输入，原文完整恢复供重试
  const clearedVersion = draftStoreMod.currentFieldVersions('p1', 'sHome2').text
  const restored = draftStoreMod.restoreDraftTextIfUnedited('p1', 'sHome2', '提示 A：原样发送', clearedVersion)
  assert.equal(restored, true)
  assert.equal(draftStoreMod.getSessionDraft('p1', 'sHome2').text, '提示 A：原样发送')
})

/* ------------------------------------------------------------------ */
/* #14 Deduplicate retried full-film correction submission            */
/* ------------------------------------------------------------------ */

test('#14 workflowContext.recordCorrection 在请求体与请求头传递稳定 clientRequestId', async () => {
  const posts = []
  const fakeHttp = {
    post: async (path, body, options) => {
      posts.push({ path, body, options })
      return { projectId: 'p1', initialized: true }
    },
  }
  const resource = workflowCtxMod.createWorkflowContextResource(fakeHttp)

  // 显式传参
  await resource.recordCorrection('p1', '调亮一点', { clientRequestId: 'corr:explicit-1' })
  assert.equal(posts[0].path, '/projects/p1/workflow/corrections')
  assert.deepEqual(posts[0].body, { text: '调亮一点', clientRequestId: 'corr:explicit-1' })
  assert.equal(posts[0].options.idempotencyKey, 'corr:explicit-1')
  assert.equal(posts[0].options.headers['X-Client-Request-Id'], 'corr:explicit-1')

  // 通过 withCorrectionClientRequestId 作用域传递（保持双参调用兼容）
  await workflowCtxMod.withCorrectionClientRequestId('corr:scoped-2', () =>
    resource.recordCorrection('p1', '换冷色调'),
  )
  assert.deepEqual(posts[1].body, { text: '换冷色调', clientRequestId: 'corr:scoped-2' })
  assert.equal(posts[1].options.idempotencyKey, 'corr:scoped-2')
  assert.equal(posts[1].options.headers['X-Client-Request-Id'], 'corr:scoped-2')
})

test('#14 全片修改失败重试不重复追加修改意见；响应丢失重试复用同一 clientRequestId；新轮次同文仍允许', async () => {
  const httpPosts = []
  let failCorrectionOnce = true
  let failCreateOnce = true

  const makeHttpStudio = () => {
    const base = fakeStudio()
    const fakeHttp = {
      post: async (path, body, options) => {
        httpPosts.push({ path, body, options })
        if (path.endsWith('/corrections')) {
          if (failCorrectionOnce) {
            failCorrectionOnce = false
            throw new Error('响应丢失')
          }
          return { projectId: 'p1', initialized: true }
        }
        if (failCreateOnce) {
          failCreateOnce = false
          throw new Error('网络中断')
        }
        return base.client.http.post(path, body, options)
      },
      get: base.client.http.get,
    }
    const wfCtx = workflowCtxMod.createWorkflowContextResource(fakeHttp)
    return {
      ...base.client,
      http: fakeHttp,
      workflowContext: {
        ...base.client.workflowContext,
        recordCorrection: wfCtx.recordCorrection,
      },
    }
  }

  api.installStudioHttpApi(makeHttpStudio())
  const pendingSubmissionRef = { current: null }
  const args = makeRealModifyArgs({
    pendingSubmissionRef,
    updatePendingSubmission: spy((state) => { pendingSubmissionRef.current = state }),
  })

  // 第 1 次尝试：recordCorrection 响应丢失抛错，pendingSubmissionRef 保留同一 idempotencyKey
  assert.equal(await realModifyMod.useRealModify(args).submitRealModify('把标题改成金色'), false)
  const firstCorrectionPost = httpPosts.find((p) => p.path.endsWith('/corrections'))
  assert.ok(firstCorrectionPost?.body?.clientRequestId, '首次尝试必须带 clientRequestId')
  assert.equal(args.review.addCorrection.calls.length, 0, '响应丢失尚未确认成功，本地不重复写')

  // 第 2 次重试（同一尝试）：recordCorrection 成功并带相同 clientRequestId，随后 submitCreation 抛错
  assert.equal(await realModifyMod.useRealModify(args).submitRealModify('把标题改成金色'), false)
  const correctionPostsAfterRetry1 = httpPosts.filter((p) => p.path.endsWith('/corrections'))
  assert.equal(correctionPostsAfterRetry1.length, 2)
  assert.equal(
    correctionPostsAfterRetry1[1].body.clientRequestId,
    firstCorrectionPost.body.clientRequestId,
    '响应丢失后的重试必须复用同一个 clientRequestId',
  )
  assert.equal(args.review.addCorrection.calls.length, 1, '落盘确认后本地记录一次')

  // 第 3 次重试（同一尝试，仅 submitCreation 需要重跑）：客户端去重，绝不再次 POST /corrections 或重复追加 review
  assert.equal(await realModifyMod.useRealModify(args).submitRealModify('把标题改成金色'), true)
  const correctionPostsAfterRetry2 = httpPosts.filter((p) => p.path.endsWith('/corrections'))
  assert.equal(correctionPostsAfterRetry2.length, 2, '同一尝试已落盘后的重试不得再次 POST /corrections')
  assert.equal(args.review.addCorrection.calls.length, 1, '本地 review 不得重复追加')
  assert.equal(pendingSubmissionRef.current, null, '成功后清空 pendingSubmissionRef')

  // 显式新轮次发送完全相同文案：生成新的 clientRequestId，正常记录
  assert.equal(await realModifyMod.useRealModify(args).submitRealModify('把标题改成金色'), true)
  const correctionPostsNewTurn = httpPosts.filter((p) => p.path.endsWith('/corrections'))
  assert.equal(correctionPostsNewTurn.length, 3, '显式新轮次相同文案必须允许正常提交')
  assert.notEqual(
    correctionPostsNewTurn[2].body.clientRequestId,
    firstCorrectionPost.body.clientRequestId,
    '新轮次必须生成全新的 clientRequestId',
  )
  assert.equal(args.review.addCorrection.calls.length, 2)
})

test('画面批注只在确认提交时解析源码，保留用户原话，工作稿失效或切换目标后阻止提交', async () => {
  const source = {
    src: 'src/index.tsx:5:12', projectId: 'p1', baseVersion: 2,
    sourceHash: 'source-2', fileHash: 'file-2', description: '右区 · NOVA · 0:01.1',
  }
  const snapshot = { version: 2, scope: 'selection', intentAction: 'modify', annotation: { label: 'NOVA', source } }
  const resolved = {
    projectId: 'p1', baseVersion: 2, sourceHash: 'source-2',
    target: { file: 'src/index.tsx', line: 5, column: 12, fileHash: 'file-2', code: '<Label />' },
  }
  const submit = spy(async () => true)
  const error = stateSpy('')
  const params = {
    projectId: 'p1', boundSessionId: 's1', activeSessionRef: { current: 's1' }, targetEpochRef: { current: 1 },
    sessionDraft: { draft: { targetSnapshot: snapshot } }, submitRealModify: submit, setRealModifyError: error,
  }
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  const run = () => workbenchSubmitMod.executeWorkbenchSubmit(params, '让它变成金色')
  const lookup = spy(async () => resolved)
  studio.client.http.post = lookup
  assert.equal(timeRangeMod.planDraftTargetRestore({ snapshot, projectId: 'p1', viewedPreview: { id: 'other' } }).kind, 'noop')
  assert.equal(lookup.calls.length, 0)
  assert.equal(await run(), true)
  assert.deepEqual(lookup.calls[0], ['/projects/p1/source/target', { src: source.src, fileHash: source.fileHash }])
  assert.deepEqual(submit.calls[0], ['让它变成金色', undefined, undefined, { ...resolved, annotationLabel: source.description }])
  for (const mismatch of [{ sourceHash: 'changed' }, { projectId: 'p2' }, { baseVersion: 3 }, { target: { ...resolved.target, fileHash: 'changed' } }]) {
    studio.client.http.post = async () => ({ ...resolved, ...mismatch })
    assert.equal(await run(), false)
    assert.match(error.value, /重新点选/)
  }
  for (const ref of [params.targetEpochRef, params.activeSessionRef]) {
    const wait = deferred()
    studio.client.http.post = () => wait.promise
    const pending = run()
    ref.current = ref.current === 1 ? 2 : 's2'
    wait.resolve(resolved)
    assert.equal(await pending, false)
  }
  assert.equal(submit.calls.length, 1)
})

test('多元素按最新编号整组解析，旧后端、失效定位、草稿错误或切换会话均不能退化到单个目标', async () => {
  const base = { projectId: 'p1', baseVersion: 2, sourceHash: 'hash' }
  const entries = ['A', 'B'].map(name => ({
    ...base, src: `src/${name}.tsx:5:12`, fileHash: name, description: name,
  }))
  const snapshot = {
    version: 2, scope: 'selection', intentAction: 'modify',
    annotation: { label: '2 处元素批注', source: entries[1] }, sourceNotes: { entries },
  }
  const submit = spy(async () => true)
  const error = stateSpy('')
  const params = {
    projectId: 'p1', boundSessionId: 's1', activeSessionRef: { current: 's1' }, targetEpochRef: { current: 1 },
    sessionDraft: { draft: { targetSnapshot: snapshot } }, submitRealModify: submit, setRealModifyError: error,
  }
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  const state = { projectId: 'p1', version: 2, sourceHash: 'hash', sourceTargetBatch: true }
  const http = studio.client.http
  http.get = async () => state
  const target = name => ({ file: `src/${name}.tsx`, line: 5, column: 12, fileHash: name, code: `<${name} />` })
  const lookup = spy(async (_url, { fileHash }) => ({ ...base, target: target(fileHash) }))
  http.post = lookup
  const text = '整体保留节奏\n[1] 改为蓝色\n再下移\n[2] 金色'
  const run = (prompt = text) => workbenchSubmitMod.executeWorkbenchSubmit(params, prompt)
  assert.equal(await run('[2] 错号'), false)
  snapshot.sourceNotes.entries = [entries[0], entries[0]]
  assert.equal(await run(), false)
  snapshot.sourceNotes.entries = entries
  for (const delta of [{ sourceTargetBatch: undefined }, { version: 5 }, { sourceHash: 'stale' }]) {
    http.get = async () => ({ ...state, ...delta })
    assert.equal(await run(), false)
  }
  assert.equal(lookup.calls.length, 0)
  http.get = async () => state
  assert.equal(await run(), true)
  assert.deepEqual(submit.calls[0], [text, undefined, undefined, {
    ...base, annotationLabel: '2 处元素批注',
    sourceTargets: [{ instruction: '改为蓝色\n再下移', target: target('A') }, { instruction: '金色', target: target('B') }],
  }])
  for (const delta of [{ file: 'src/C.tsx' }, { line: 7 }, { column: 4 }, { fileHash: 'stale' }]) {
    http.post = async (url, body) => {
      const result = await lookup(url, body)
      return body.fileHash === 'A' ? result : { ...result, target: { ...result.target, ...delta } }
    }
    assert.equal(await run(), false)
    assert.match(error.value, /第 2 处/)
  }
  for (const ref of [params.targetEpochRef, params.activeSessionRef]) {
    http.post = async (url, body) => {
      if (body.fileHash === 'B') ref.current = ref.current === 1 ? 2 : 's2'
      return lookup(url, body)
    }
    assert.equal(await run(), false)
  }
  assert.equal(submit.calls.length, 1)
})

test('多元素修改只在制作请求中携带 JSX，消息与本地重试记录保留定位摘要', async () => {
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  const args = makeRealModifyArgs()
  const sourceTargets = ['标题', '图标'].map((name, index) => ({
    instruction: name + '改色',
    target: { file: 'src/Card.tsx', line: index + 1, column: 2, fileHash: 'abc', code: `<SecretJSX name="${name}" />` },
  }))
  const target = { projectId: 'p1', baseVersion: 3, sourceHash: 'worktree', sourceTargets, annotationLabel: '2 处元素批注' }
  const prompt = '[1] 标题改色\n[2] 图标改色'
  assert.equal(await realModifyMod.useRealModify(args).submitRealModify(prompt, undefined, undefined, target), true)
  const jobs = studio.called('http.post').filter(([, url]) => url.endsWith('/creation-jobs'))
  assert.equal(jobs.length, 1)
  const body = jobs[0][2]
  assert.deepEqual(body.sourceTargets, sourceTargets)
  assert.equal(body.outputMode, 'draft')
  assert.equal(body.sourceHash, 'worktree')
  assert.equal(body.baseVersion, 3)
  assert.ok(!body.target && !body.scope && !body.previewImage)
  assert.match(JSON.stringify(args.threads.sendMessage.calls), /2 处元素批注/)
  assert.match(JSON.stringify(args.updatePendingSubmission.calls), /src\/Card.tsx/)
  assert.doesNotMatch(JSON.stringify([args.threads.sendMessage.calls, args.updatePendingSubmission.calls]), /SecretJSX/)
})

const liveScopes = JSON.parse(readFileSync(new URL('../../backend/src/test/resources/live-frame-scopes.json', import.meta.url), 'utf8'))
const liveImage = 'data:image/png;base64,iVBORw0KGgo='

function renderHook(hook) {
  let result
  renderToStaticMarkup(createElement(function Probe() { result = hook(); return null }))
  return result
}

async function liveFixture() {
  const { useTimelineManifest } = await server.ssrLoadModule('/src/features/workbench/hooks/modify-target/useTimelineManifest.ts')
  const sourceState = { projectId: 'p1', sourceHash: 'files=1;sha256=' + 'a'.repeat(64), version: 0, dirty: true }
  const studio = fakeStudio({ sourceState, creationResult: { state: 'edited', reply: '', resources: [] } })
  api.installStudioHttpApi(studio.client)
  const draft = { text: '', attachments: [], targetSnapshot: null, intentAction: 'modify' }
  const args = makeRealModifyArgs({
    tasks: { currentScene: async () => ({ scene: null }) }, sessionId: 'sA', boundSessionId: 'sA',
    sessionDraft: { draft, updateDraft: patch => Object.assign(draft, patch) },
    targetEpochRef: { current: 0 }, references: [], setPreviewLocation: spy(),
    setTargetReference(ref) { args.references = [ref]; args.targetEpochRef.current++ },
    projectVersion: { version: null, authoritative: false }, viewedStanding: 'not_applicable',
    previewReady: true, previewDuration: 0, backendCapability: { status: 'ready', imageSupported: true, spanSupported: true },
    activeLive: { meta: { width: 960, height: 540 }, worktree: { ...sourceState }, duration: 2, tracks: [] },
    live: { fps: 30, frame: 15, pause: spy(), capture: async frame => ({ ok: true, frame, width: 960, height: 540, image: liveImage }) },
  })
  const manifest = (over = {}) => renderHook(() => useTimelineManifest({ ...args, ...over }))
  const capture = () => {
    const current = manifest()
    return renderHook(() => frameCaptureMod.useFrameCapture({ ...args, ...current }))
  }
  const note = (text, combine = false) => ({
    text, combine, label: '框选区域', current: () => true,
    append: text => { draft.text += text }, write: text => { draft.text = text },
  })
  const submit = () => workbenchSubmitMod.executeWorkbenchSubmit({ ...args, ...manifest(), ...realModifyMod.useRealModify(args) }, draft.text)
  return { sourceState, studio, draft, args, manifest, capture, note, submit }
}

test('未出片时实时预览支持画面和时间段，预渲染仅开放时间线，历史版本保持只读', async () => {
  const { manifest } = await liveFixture()
  const live = manifest()
  assert.equal(live.timelineOpsCapability.allowed, true)
  assert.equal(live.aiModifyTargetCapability.allowed, true)
  assert.equal(live.spanModifyCapability.allowed, true)
  const preview = manifest({ activeLive: null, timelinePreview: { id: 'preview-render' }, previewDuration: 2 })
  assert.equal(preview.timelineOpsCapability.allowed, true)
  assert.equal(preview.aiModifyTargetCapability.allowed, false)
  assert.equal(preview.spanModifyCapability.allowed, false)
  assert.equal(manifest({ viewedStanding: 'historical' }).aiModifyTargetCapability.allowed, false)
})

const liveBox = { x: .25, y: .25, w: .5, h: .5 }
for (const kind of ['frame', 'region', 'annotations']) {
  test('未出片工作稿取帧到创作作业 JSON，与后端共同核验 ' + kind, async t => {
    const { sourceState, studio, draft, args, manifest, capture, note, submit } = await liveFixture()
    if (kind === 'frame') {
      assert.ok(await capture().referenceFrame())
      draft.text = '调亮标题'
    } else {
      assert.ok(await capture().referenceRegion(liveBox, note('调亮标题')))
      if (kind === 'annotations') {
        assert.ok(await capture().referenceRegion({ x: 0, y: 0, w: .1, h: .1 }, note('缩小角标', true)))
        // 仅替代 Node 缺少的图片解码和画布，拼图与批注序号走真实逻辑。
        globalThis.Image = class { naturalWidth = 960; naturalHeight = 540; set src(_url) { this.onload() } }
        globalThis.document = { createElement: () => ({
          getContext: () => new Proxy({}, { get: () => () => ({ width: 24 }) }),
          toDataURL: () => 'data:image/jpeg;base64,/9j/',
        }) }
        t.after(() => { delete globalThis.Image; delete globalThis.document })
      }
    }
    const snapshot = draft.targetSnapshot
    assert.equal(snapshot.version, 0)
    assert.equal(snapshot.versionSeries, 'scene')
    assert.equal(snapshot.versionConfirmed, true)
    assert.match(snapshot.label, /^工作稿/)
    assert.equal(args.references[0].source.visualId, 'worktree:p1')
    assert.equal(manifest().targetEvaluation.status, kind === 'annotations' ? 'valid_annotations' : 'valid_frame')
    const changed = { ...args.activeLive, worktree: { ...sourceState, sourceHash: 'changed' } }
    assert.equal(manifest({ activeLive: changed }).targetEvaluation.status, 'unsupported_target')
    assert.equal(manifest({ activeLive: null }).targetEvaluation.status, 'unsupported_target')
    assert.equal(manifest({ activeLive: { ...args.activeLive, worktree: { ...sourceState, version: 1 } } }).targetEvaluation.status, 'unsupported_target')
    assert.equal(manifest({ activeLive: { ...args.activeLive, duration: 3 } }).targetEvaluation.status, 'unsupported_target')
    const hash = sourceState.sourceHash
    sourceState.sourceHash = 'new-worktree'
    assert.equal(await submit(), false)
    assert.match(args.setRealModifyError.value, /工作稿已变化/)
    assert.equal(studio.called('http.post').filter(([, path]) => path.endsWith('/creation-jobs')).length, 0)
    sourceState.sourceHash = hash
    assert.equal(await submit(), true, args.setRealModifyError.value)
    const body = studio.called('http.post').find(([, path]) => path.endsWith('/creation-jobs'))[2]
    assert.equal(body.outputMode, 'draft')
    assert.equal(body.baseVersion, 0)
    assert.equal(body.sourceHash, hash)
    assert.equal(body.previewImage, kind === 'annotations' ? 'data:image/jpeg;base64,/9j/' : liveImage)
    assert.deepEqual(body.scope, liveScopes[kind])
  })
}

test('单张实时截帧重载后复核版本、工作稿指纹和原始图像，缺失身份或旧缓存不能取代', async () => {
  const { args, draft, manifest, capture } = await liveFixture()
  assert.ok(await capture().referenceRegion(liveBox))
  draftPersistMod.persistDraft('p1:sA', draft)
  const snapshot = draftPersistMod.loadPersistedDraft('p1:sA').targetSnapshot
  const plan = timeRangeMod.planDraftTargetRestore({ projectId: 'p1', viewedPreview: null, snapshot })
  assert.equal(plan.kind, 'restore')
  const evaluate = (patch, image = null) => manifest({
    references: [plan.reference], capturedPreview: { current: image },
    sessionDraft: { draft: { targetSnapshot: { ...snapshot, ...patch } } },
  }).targetEvaluation
  const restored = evaluate({})
  assert.equal(restored.status, 'valid_frame')
  assert.equal(restored.image, liveImage)
  assert.deepEqual(restored.capture.region, liveScopes.region.region)
  assert.equal(evaluate({ version: 1 }).status, 'unsupported_target')
  assert.equal(evaluate({ previewImage: null }, args.capturedPreview.current).status, 'unsupported_target')
  assert.equal(evaluate({ liveFrame: null }, args.capturedPreview.current).status, 'unsupported_target')
})

test('工作稿版本、指纹或预览时长在截帧期间变化，拒绝迟到的截图', async () => {
  const started = {
    projectId: 'p1', sessionId: 'sA', visualId: 'worktree:p1', mode: 'live',
    targetEpoch: 1, revision: 0, sourceHash: 'before', liveDurationMs: 2000,
  }
  for (const patch of [{ revision: 1 }, { sourceHash: 'after' }, { liveDurationMs: 3000 }]) {
    let token = started
    const result = await frameCaptureMod.runGuardedFrameCapture({
      readToken: () => token,
      capture: async () => { token = { ...started, ...patch }; return liveImage },
      onApply: () => assert.fail('过期截图不能成为当前目标'),
    })
    assert.equal(result, null)
  }
})

test('实时单帧和区域必须有指纹、匹配的版本、有效时长与像素边界', () => {
  const base = { live: true, version: 0, sourceHash: 'current', liveDurationMs: 2000 }
  const build = patch => targetEvalMod.buildCreationScope({
    kind: 'frame', baseVersion: 0, atSeconds: 2, frameWidth: 960, frameHeight: 540,
    annotationBase: base, ...patch,
  })
  assert.equal(build({}).ok, true)
  for (const annotationBase of [
    undefined, { ...base, version: 1 }, { ...base, sourceHash: '' },
    ...[0, -1, 1999, 2000.5, undefined, NaN].map(liveDurationMs => ({ ...base, liveDurationMs })),
  ]) assert.equal(build({ annotationBase }).ok, false)
  const regionPx = { x: 950, y: 10, width: 20, height: 10 }
  assert.equal(build({ regionPx }).ok, false)
  assert.equal(build({ kind: 'region', regionPx }).ok, false)
  assert.equal(build({ span: { start: 0, end: 1 } }).ok, false)
})
