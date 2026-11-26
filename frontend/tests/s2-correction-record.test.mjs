import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { fakeStudio, installBrowserGlobals, spy, startViteForModules, stateSpy } from './support/fake-studio.mjs'

/*
 * S2：框选 / 时间段修改失败后重发，审阅记录（review.addCorrection）只记一次。
 * 记录只有 id / text / createdAt，重发会换新的 requestId，原先每次失败都追加一条。
 */

let server, api, useRealModify, guard
installBrowserGlobals()

before(async () => {
  server = await startViteForModules()
  api = await server.ssrLoadModule('/src/api/index.ts')
  ;({ useRealModify } = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useRealModify.ts'))
  guard = await server.ssrLoadModule('/src/features/workbench/services/correctionRecordGuard.ts')
})
after(async () => { api?.installStudioHttpApi(null); await server?.close() })

/** 按顺序给出每次创作的结果（'failed' / 'rendered'），并记下每次的 requestId。 */
function scripted(outcomes) {
  const requestIds = []
  let i = 0
  const studio = fakeStudio({
    'http.post': async (path, body) => {
      const state = outcomes[Math.min(i++, outcomes.length - 1)]
      requestIds.push(body.requestId)
      const result = state === 'failed'
        ? { state: 'failed', reply: '构造的失败：渲染进程退出', version: null, resources: [] }
        : { state: 'rendered', reply: '已放大标题', version: 4, resources: [] }
      return {
        projectId: 'p1', requestId: body.requestId, sessionId: body.sessionId ?? null, userMessageId: body.userMessageId ?? null,
        state, phase: 'done', result: { ...result, requestId: body.requestId, userMessageId: body.userMessageId },
        error: state === 'failed' ? result.reply : null, createdAt: '',
      }
    },
  })
  api.installStudioHttpApi(studio.client)
  return { studio, requestIds }
}

const lead = { id: 'v3', origin: 'scene', revision: 3, file: '/r/v3.mp4' }
const span = { start: 1, end: 2.4 }

/** 同一个工作台实例的参数：多次提交共用 review / correctionAttempt，模拟用户在同一页重发。 */
function makeArgs() {
  let userSeq = 0
  return {
    buildRequest: (prompt, kind, constraints) => ({ kind, prompt, scope: 'project', sceneIds: [], references: [], constraints }),
    capturedPreview: { current: null },
    chat: { appendMessage: spy() },
    constraints: { preserveCamera: false, preserveCaptions: false, limitToSelection: false, reuseExistingComponents: false },
    correctionAttempt: { current: null },
    currentSceneState: null,
    ensureBoundSession: spy(async () => ({ sessionId: 's1' })),
    filmProject: { ready: true },
    focusFeedback: spy(),
    pendingSubmissionRef: { current: null },
    previewDuration: 4,
    previewMediaRef: { current: null },
    projectId: 'p1',
    projectVersionLead: lead,
    realModifyBusy: false,
    realRenderBusy: false,
    refreshCurrentScene: spy(async () => {}),
    remoteCreationBusy: false,
    rereadRuns: spy(),
    review: { addCorrection: spy(), brief: { original: '' }, keepNotes: '', record: spy() },
    sceneVersions: { refresh: spy(async () => {}) },
    setAgentReply: stateSpy(''), setAwaitingActive: stateSpy(false), setBottomTab: stateSpy('changes'),
    setComparison: stateSpy(null), setCurrentSceneState: stateSpy(null), setExecutionPhase: stateSpy(''),
    setNotice: stateSpy(''), setPendingPlayback: stateSpy(null), setRealModifyBusy: stateSpy(false),
    setRealModifyError: stateSpy(''), setSelectedArtifactId: stateSpy(null), setSelectedVisual: spy(),
    setSourceCreationBusy: stateSpy(false), setUnsavedReplies: stateSpy([]), setUsedResources: stateSpy([]),
    sourceOperation: { current: false },
    submissionEngine: { model: 'm1', harness: 'h1' },
    tasks: { currentScene: spy(async () => ({ scene: { initialized: true, version: 3 } })), startModify: spy(async () => ({ taskId: 't1' })) },
    threads: { sendMessage: spy(async (_sid, _text, opts) => ({ id: opts?.role === 'assistant' ? 'ai-1' : `u-${++userSeq}` })), appendExtraMessage: spy() },
    updatePendingSubmission: spy(),
    viewedPreview: lead,
  }
}

/* 命名以 use 开头：这里是在测试里直接驱动 Hook（与 real-modify.test 同法），不是组件 */
const useSubmit = (args) => useRealModify(args).submitRealModify('把这段里的标题再放大一点', span)
const corrections = (args) => args.review.addCorrection.calls.map(([t]) => t)

beforeEach(() => { sessionStorage.clear() })

test('时间段修改：失败 → 重发 → 再失败，审阅记录只有 1 条，两次是不同的 requestId', async () => {
  const { requestIds } = scripted(['failed', 'failed'])
  const args = makeArgs()
  assert.equal(await useSubmit(args), false)
  assert.equal(corrections(args).length, 1, '第一次失败要记下，让用户看得到这条意见提过')
  assert.match(corrections(args)[0], /用户原话：把这段里的标题再放大一点/)
  assert.equal(await useSubmit(args), false)
  assert.equal(corrections(args).length, 1, '重发再失败不再追加')
  assert.equal(requestIds.length, 2)
  assert.notEqual(requestIds[0], requestIds[1], '前提：重发确实换了 requestId（原缺陷成立的条件）')
  assert.match(args.setRealModifyError.value, /构造的失败/)
})

test('时间段修改：失败 → 重发成功，审阅记录仍只有 1 条，成功结果照常记录', async () => {
  scripted(['failed', 'rendered'])
  const args = makeArgs()
  assert.equal(await useSubmit(args), false)
  assert.equal(await useSubmit(args), true)
  assert.equal(corrections(args).length, 1)
  assert.equal(args.review.record.calls.length, 1, '成功那次的审阅结果照常写入')
  assert.equal(args.review.record.calls[0][1].resultVersion, 4)
})

test('成功路径不受影响：每次成功的提交各记一条（成功后清掉标记，再提同一句是新请求）', async () => {
  scripted(['rendered', 'rendered'])
  const args = makeArgs()
  assert.equal(await useSubmit(args), true)
  assert.equal(corrections(args).length, 1)
  assert.equal(await useSubmit(args), true)
  assert.equal(corrections(args).length, 2)
})

test('换一句意见失败后不受上一条标记影响', async () => {
  scripted(['failed', 'failed'])
  const args = makeArgs()
  await useSubmit(args)
  await useRealModify(args).submitRealModify('把背景调暗', span)
  assert.equal(corrections(args).length, 2)
})

test('守卫：同一基准版本 + 同文字判为同一请求；换版本则是新请求；存储不可用时本页内仍去重', () => {
  const k3 = guard.correctionRecordKey(3, ' 放大标题 ')
  assert.equal(k3, guard.correctionRecordKey(3, '放大标题'))
  assert.notEqual(k3, guard.correctionRecordKey(4, '放大标题'))
  const real = globalThis.sessionStorage
  globalThis.sessionStorage = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } }
  try {
    const add = spy()
    assert.equal(guard.noteTargetedCorrection('p-mem', k3, true, add), true)
    assert.equal(guard.noteTargetedCorrection('p-mem', k3, true, add), false)
    assert.equal(guard.noteTargetedCorrection('p-mem', k3, false, add), false)
    assert.equal(guard.noteTargetedCorrection('p-mem', k3, false, add), true, '成功后标记已清')
    assert.equal(add.calls.length, 2)
  } finally { globalThis.sessionStorage = real }
})
