import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fakeStudio, installBrowserGlobals, spy, startViteForModules, stateSpy } from './support/fake-studio.mjs'

/*
 * 工作台对话区流式体验回归（从原独立对话页迁移至工作台右栏）：
 *   1. submitFilmCorrection 受理任务后立刻 upsertCreationJob，唤醒 creationTurnsStore 实时 SSE 流；
 *   2. 用户主动取消（cancelled）按中性停止处理，不设红错、不返回 false（不把原话回填草稿），并强制刷新消息；
 *   3. RightPanelThread 完整渲染流式思考块、工具列表、平滑正文、过程折叠行、诊断线与交互提问卡；
 *   4. RightPanelThread 历史消息通过 React.memo 隔离，切回运行中会话不抢滚，支持提问卡回发/重试/检查点；
 *   5. RightPanel 接入创作回合停止、运行中插话（steer）/排队追问与 todo_write 任务清单抽屉；
 *   6. thread-shared.css 补齐独立对话页收敛后缺失的 cv3-* 公共样式且不残留未定义 --cv-* 变量。
 */

let server
let api
let submitFilmCorrection
let creationStore
let RightPanelThread
let h
let render

installBrowserGlobals()
Object.assign(globalThis.window, {
  addEventListener: () => {},
  removeEventListener: () => {},
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
})

before(async () => {
  server = await startViteForModules()
  api = await server.ssrLoadModule('/src/api/index.ts')
  ;({ submitFilmCorrection } = await server.ssrLoadModule('/src/features/workbench/services/submitFilmCorrection.ts'))
  creationStore = await server.ssrLoadModule('/src/features/chat/services/creationTurnsStore.ts')
  ;({ RightPanelThread } = await server.ssrLoadModule('/src/features/workbench/components/rightpanel/RightPanelThread.tsx'))
  h = (await import('react')).createElement
  render = (await import('react-dom/server')).renderToStaticMarkup
})

after(async () => {
  api?.installStudioHttpApi(null)
  await server?.close()
})

let studio
beforeEach(() => {
  studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
})

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

function makeFilmCorrectionArgs(over = {}) {
  let userSeq = 0
  return {
    buildRequest: (prompt, kind, constraints) => ({ kind, prompt, scope: 'project', sceneIds: [], references: [], constraints }),
    capturedPreview: { current: null },
    chat: { appendMessage: spy(), removeMessage: spy() },
    constraints: { preserveCamera: false, preserveCaptions: false, limitToSelection: false, reuseExistingComponents: false },
    correctionAttempt: { current: null },
    currentSceneState: null,
    ensureBoundSession: spy(async () => ({ sessionId: 's-stream' })),
    filmProject: { ready: true },
    focusFeedback: spy(),
    pendingSubmissionRef: { current: null },
    previewDuration: 10,
    previewMediaRef: { current: null },
    projectId: 'p-stream',
    projectVersionLead: null,
    realModifyBusy: false,
    realRenderBusy: false,
    refreshCurrentScene: spy(async () => {}),
    remoteCreationBusy: false,
    rereadRuns: spy(),
    review: { addCorrection: spy(), brief: { original: '初始创意' }, keepNotes: '', record: spy() },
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
      sendMessage: spy(async (_sid, _text, opts) => ({ id: opts?.role === 'assistant' ? 'ai-1' : `u-stream-${++userSeq}` })),
      appendExtraMessage: spy(),
      loadMessages: spy(async () => {}),
    },
    updatePendingSubmission: spy(),
    viewedPreview: null,
    ...over,
  }
}

test('submitFilmCorrection：任务受理后立刻 upsertCreationJob，通知 creationTurnsStore 开启实时流追踪', async () => {
  const projectId = 'p-upsert-live'
  const seenStates = []
  let pollCount = 0
  studio = fakeStudio({
    'http.get': async (path) => {
      if (String(path).endsWith('/source/state')) return { projectId, version: 3, sourceHash: 'hash-3' }
      if (String(path).endsWith('/creation-jobs')) return []
      if (String(path).includes('/creation-jobs/')) {
        pollCount += 1
        return {
          projectId,
          requestId: 'u-stream-1',
          sessionId: 's-upsert',
          userMessageId: 'u-stream-1',
          state: 'edited',
          phase: 'done',
          createdAt: '2026-12-23T01:00:00Z',
          result: { state: 'edited', reply: '已把开场节奏收紧。', resources: [], assistantMessageId: 'ai-srv-1' },
          error: null,
        }
      }
      return []
    },
    'http.post': async (path) => {
      if (String(path).endsWith('/creation-jobs')) {
        return {
          projectId,
          requestId: 'u-stream-1',
          sessionId: 's-upsert',
          userMessageId: 'u-stream-1',
          state: 'running',
          phase: 'editing',
          createdAt: '2026-12-23T01:00:00Z',
          result: null,
          error: null,
        }
      }
      return {}
    },
  })
  api.installStudioHttpApi(studio.client)

  const unsub = creationStore.watchCreation(projectId, 's-upsert', () => {
    const snap = creationStore.creationSnapshot(projectId)
    seenStates.push(snap.jobs.map((j) => `${j.requestId}:${j.state}:${j.phase}`))
  })

  try {
    const args = makeFilmCorrectionArgs({
      projectId,
      ensureBoundSession: spy(async () => ({ sessionId: 's-upsert' })),
    })
    const ok = await submitFilmCorrection(args, {
      prompt: '把开场节奏收紧',
      context: { initialized: true },
      baseline: { scene: { initialized: true, version: 3 } },
      correctionText: '把开场节奏收紧',
    })
    assert.equal(ok, true)
    assert.ok(pollCount >= 1)
    assert.ok(
      seenStates.some((list) => list.includes('u-stream-1:running:editing')),
      `应立刻把运行中任务写入 creationTurnsStore，实际快照序列：${JSON.stringify(seenStates)}`,
    )
    const appendedAi = args.chat.appendMessage.calls.find((c) => c[0]?.role === 'ai')?.[0]
    assert.equal(appendedAi?.render?.state, 'edited', '落盘前的本地 AI 消息应带 render 元信息防止闪烁')
  } finally {
    unsub()
  }
})

test('submitFilmCorrection：用户主动停止（cancelled）按中性停止处理，不设红错、不回填草稿并拉回落盘过程', async () => {
  const projectId = 'p-cancel-neutral'
  studio = fakeStudio({
    'http.get': async (path) => {
      if (String(path).endsWith('/source/state')) return { projectId, version: 3, sourceHash: 'hash-3' }
      if (String(path).endsWith('/creation-jobs')) return []
      return []
    },
    'http.post': async (path) => {
      if (String(path).endsWith('/creation-jobs')) {
        return {
          projectId,
          requestId: 'u-stream-1',
          sessionId: 's-cancel',
          userMessageId: 'u-stream-1',
          state: 'cancelled',
          phase: 'editing',
          createdAt: '2026-12-23T01:00:00Z',
          result: null,
          error: '制作已取消',
        }
      }
      return {}
    },
  })
  api.installStudioHttpApi(studio.client)

  const args = makeFilmCorrectionArgs({
    projectId,
    ensureBoundSession: spy(async () => ({ sessionId: 's-cancel' })),
  })
  const ok = await submitFilmCorrection(args, {
    prompt: '试试另一种配色',
    context: { initialized: true },
    baseline: { scene: { initialized: true, version: 3 } },
    correctionText: '试试另一种配色',
  })
  assert.equal(ok, true, '主动停止不是发送失败，不能返回 false 把已发原话回填进输入框')
  assert.equal(args.setRealModifyError.value, '', '主动停止不应显示红色错误条')
  assert.match(args.setNotice.value, /已停止/)
  assert.equal(args.threads.loadMessages.calls.length, 1, '主动停止后应强拉一次服务端消息保留已输出内容')
  assert.deepEqual(args.threads.loadMessages.calls[0], ['s-cancel', { force: true }])
})

test('RightPanelThread 渲染流式思考块、工具列表、平滑正文、过程折叠行与交互提问卡', () => {
  const projectId = 'p-thread-ssr'
  const sessionId = 's-thread-ssr'
  // 预写入一条运行中任务与实时进度事件
  creationStore.upsertCreationJob(projectId, {
    requestId: 'req-live-1',
    sessionId,
    userMessageId: 'u-2',
    state: 'running',
    phase: 'editing',
    createdAt: '2026-12-23T01:10:00Z',
    result: null,
    error: null,
  })
  // 构造历史完成轮（带思考、工具和提问表单）+ 当前流式轮（带思考段与正文）
  const messages = [
    { id: 'u-1', role: 'user', text: '把主标题改成暖金色', at: 1700000000000, projectId, sessionId },
    {
      id: 'a-1',
      role: 'ai',
      taskId: 'u-1',
      text: '已完成配色调整，请确认下一步方向。\n\n<question-form>{"id":"q1","title":"确认字幕风格","questions":[{"id":"style","label":"字幕风格","options":[{"id":"clean","label":"极简无衬线"}]}]}</question-form>',
      thinkingSegments: [{ text: '先检查主标题样式变量。', textOffset: 0, order: 0 }],
      executedTools: [{ callId: 'tc-1', name: 'fileChange', arguments: '{"path":"src/Title.tsx"}', done: true }],
      at: 1700000005000,
      projectId,
      sessionId,
      render: { state: 'edited', elapsedMs: 12000 },
    },
    { id: 'u-2', role: 'user', text: '顺便把转场调顺滑一点', at: 1700000020000, projectId, sessionId },
    {
      id: 'a-2',
      role: 'ai',
      taskId: 'u-2',
      text: '第一行：正在核对转场时长。',
      thinkingSegments: [
        { text: '核对第 1 镜到第 2 镜的帧偏移。\n检查缓动参数。', textOffset: 0, order: 0 },
        { text: '正在规划柔光强度与淡入帧数。', textOffset: 13, order: 2 },
      ],
      executedTools: [{ callId: 'tc-2', name: 'commandExecution', arguments: '{"command":"bash -lc \'ls src\'"}', done: false, textOffset: 0, order: 1 }],
      diagnostics: [{ kind: 'retry', detail: 'stream reconnected' }],
      streaming: true,
      at: 1700000022000,
      projectId,
      sessionId,
    },
  ]

  const thread = h(RightPanelThread, {
    activeDone: false,
    activeLive: false,
    activeRecord: null,
    activeTask: null,
    cancelTask: () => {},
    currentSession: {
      id: sessionId,
      projectId,
      origin: 'server',
      title: '测试会话',
      messagesLoaded: true,
      messages,
      updatedAt: 1700000022000,
    },
    executionPhase: 'editing',
    getRoundOutcome: () => null,
    isSessionLoading: false,
    latestEvent: undefined,
    messages,
    onCancelQueued: () => {},
    onClearRoundOutcome: () => {},
    onOpenTask: () => {},
    onResumeRequest: () => {},
    onRetryMessages: () => {},
    onRetrySaveAllReplies: () => {},
    onRetrySaveReply: () => {},
    onStartQueued: () => {},
    pending: [],
    projectId,
    realModifyBusy: true,
    records: [],
    unsavedReplies: [],
    send: () => {},
    retryLastRound: () => {},
  })

  const collapsed = render(thread)
  assert.match(collapsed, /cv3-process-toggle/)
  assert.doesNotMatch(collapsed, /rb-root|tl-root/)
  assert.match(collapsed, /执行中/)
  localStorage.setItem('fengmotion:settings', JSON.stringify({ autoExpandThinking: true }))
  const html = render(thread)
  localStorage.removeItem('fengmotion:settings')
  // 打开偏好后历史轮与当前轮都可以手动折叠
  assert.match(html, /cv3-process-toggle/)
  // 当前流式轮包含 T3 风格流式思考块（正在思考 + 扫光）
  assert.match(html, /rb-root/)
  assert.match(html, /rb-title--live/)
  assert.match(html, /正在思考/)
  // 当前流式轮包含工具列表（剥离 bash -lc）
  assert.match(html, /tl-root/)
  assert.doesNotMatch(html, /bash -lc/)
  // 过程诊断分隔线
  assert.match(html, /cv3-diagnostic/)
  // 流式正文保持逐行结构与流式标记
  assert.match(html, /data-streaming/)
  // 保留眼睛机器人头像
  assert.match(html, /wb-ai-who/)
})

test('结构契约：工作台对话区具备 memo 隔离、切回不抢滚、插话/排队、创作停止、待办清单与完整公共样式', () => {
  const thread = src('features/workbench/components/rightpanel/RightPanelThread.tsx')
  assert.match(thread, /const UserMessage = memo\(function UserMessage/)
  assert.match(thread, /const WorkbenchAiBlock = memo\(function WorkbenchAiBlock/)
  assert.match(thread, /const noChangeByTaskId = useMemo/)
  assert.match(thread, /CheckpointDrawer/)
  assert.match(thread, /prevSessionForFollowRef/, '切回已在运行的会话不应强行拉底覆盖阅读位置')
  assert.match(thread, /send=\{sendAndFollow\}/, '工作台对话区提问卡应可交互回发并恢复跟随')

  const rp = src('features/workbench/components/RightPanel.tsx')
  assert.match(rp, /useCreationTurns\(projectId, currentSession\?\.id\)/)
  assert.match(rp, /steerCreationJob\(projectId, runningCreation\.requestId/)
  assert.match(rp, /ChecklistDrawer/)
  assert.match(rp, /canStop=\{canStopCurrent\}/)
  assert.match(rp, /立即插话/)
  assert.match(rp, /排队发送/)

  const css = src('features/chat/styles/components/thread-shared.css')
  for (const selector of ['.cv3-process-toggle', '.cv3-notice', '.cv3-divider', '.cv3-diagnostic', '.cv3-changes', '.cv3-queue', '.cv3-todo-dock']) {
    assert.ok(css.includes(selector), `thread-shared.css 缺少公共样式 ${selector}`)
  }
  assert.doesNotMatch(css, /var\(--cv-/, 'thread-shared.css 不应引用未在工作台定义的 --cv-* 局部变量')
})

test('Bot 主对话隐藏过程，执行流沿用工作台消息布局并区分只读结果', async () => {
  const { AiMessageBlock } = await server.ssrLoadModule('/src/features/chat/components/conversation/AiMessageBlock.tsx')
  const { ExecutionThread } = await server.ssrLoadModule('/src/features/workbench/components/rightpanel/RightPanelThread.tsx')
  const user = { id: 'u', role: 'user', text: '写一版口播' }
  const m = {
    id: 'a', role: 'ai', taskId: 'u', text: '从第一缕晨光开始。',
    executedTools: [{ callId: 't', name: 'read_file', arguments: '{"path":"notes.md"}', done: true, textOffset: 0 }],
    diagnostics: [{ kind: 'retry', detail: '已重试' }],
    render: { state: 'edited', elapsedMs: 1700 },
  }
  const projectId = 'p-bot-flow'
  const main = render(h(AiMessageBlock, { m, projectId, answerOnly: true, isLast: true, pending: false }))
  assert.match(main, /从第一缕晨光开始/)
  assert.doesNotMatch(main, /cv3-process-toggle|cv3-diagnostic|tl-root/)
  const flow = render(h(ExecutionThread, {
    projectId, messages: [user, m], currentSession: { id: 's-bot-flow', origin: 'server', messagesLoaded: true },
    execution: { author: '阿墨', face: '头像', scrollKey: 'bot-flow:s-bot-flow', readOnly: new Set(['u']) },
    realModifyBusy: false, executionPhase: '',
  }))
  assert.match(flow, /wb-thread-col/)
  assert.match(flow, /阿墨/)
  assert.match(flow, /cv3-process-toggle/)
  assert.match(flow, /cv3-diagnostic/)
  assert.doesNotMatch(flow, /已改工作稿/)
})

test('Bot 头像资料展示真实任务与采用状态，运行中禁用分配且不泄漏执行内容', async () => {
  const { BotOverview } = await server.ssrLoadModule('/src/features/bots/components/BotOverview.tsx')
  const { BOT_TEMPLATES } = await server.ssrLoadModule('/src/features/bots/model/templates.ts')
  const { newBotFromTemplate } = await server.ssrLoadModule('/src/features/bots/model/botModel.ts')
  const bot = newBotFromTemplate(BOT_TEMPLATES.find((t) => t.id === 'script'), new Date().toISOString(), 'script')
  const props = { bot, projectName: '山间咖啡', runs: [], adoptions: [], running: false }
  const empty = render(h(BotOverview, props))
  assert.match(empty, /小羽 · 创意编导/)
  assert.match(empty, /还没有任务记录/)
  assert.match(empty, /分配任务/)
  const run = { id: 'r', startedAt: new Date().toISOString(), userText: '清晨的咖啡园', state: 'completed', reply: '未展开的正文' }
  const active = render(h(BotOverview, {
    ...props, running: true, runs: [{ ...run, id: 'next', state: 'running', userText: '缩短口播' }, run],
    adoptions: [{ runId: 'r' }],
  }))
  assert.match(active, /缩短口播/)
  assert.match(active, /清晨的咖啡园/)
  assert.match(active, /disabled[^>]*>进行中/)
  assert.match(active, /已采用 · /)
  assert.doesNotMatch(active, /未展开的正文|cv3-live-status/)
})

test('只在所有运行任务都有同一请求的进度流时抑制轮询，断流和排队继续查询', async () => {
  const projectId = 'p-sse-poll'
  const job = { projectId, requestId: 'edit', sessionId: 'chat', state: 'running', phase: 'editing' }
  let channel
  const response = new Response(new ReadableStream({ start(c) { channel = c } }))
  const emit = requestId => channel.enqueue(new TextEncoder().encode(
    'data: ' + JSON.stringify({ type: 'text', requestId, delta: '进行中' }) + '\n\n'))
  const turn = () => new Promise(resolve => setImmediate(resolve))
  studio = fakeStudio({ 'http.get': async () => [job] })
  studio.client.config = { streamIdleTimeoutMs: 10000 }
  studio.client.http.openEventStream = async () => response
  studio.client.workflowContext.creationProgress = async () => null
  api.installStudioHttpApi(studio.client)
  const stop = creationStore.watchCreation(projectId, job.sessionId, () => {})
  const covered = () => creationStore.creationStreamCoversJobs(projectId)
  try {
    await turn()
    assert.equal(covered(), false)
    emit('previous')
    await turn()
    assert.equal(covered(), false)
    emit(job.requestId)
    await turn()
    assert.equal(covered(), true)
    creationStore.upsertCreationJob(projectId, { ...job, requestId: 'next', queued: true })
    assert.equal(covered(), false)
    creationStore.upsertCreationJob(projectId, { ...job, requestId: 'next', state: 'cancelled' })
    assert.equal(covered(), true)
    channel.close()
    await turn()
    assert.equal(covered(), false)
  } finally { stop() }
})
