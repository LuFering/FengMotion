import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fakeStudio, installBrowserGlobals, spy, stateSpy, startViteForModules } from './support/fake-studio.mjs'

let server
let apiMod
let errorsMod
let taskEventsMod
let libraryMod
let submitMod
let uploadsMod
let recordsMod
let useRecordsMod
let creationStoreMod

before(async () => {
  installBrowserGlobals()
  server = await startViteForModules()
  apiMod = await server.ssrLoadModule('/src/api/index.ts')
  errorsMod = await server.ssrLoadModule('/src/api/errors.ts')
  taskEventsMod = await server.ssrLoadModule('/src/api/streams/taskEvents.ts')
  libraryMod = await server.ssrLoadModule('/src/api/library.ts')
  submitMod = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useWorkbenchSubmit.ts')
  uploadsMod = await server.ssrLoadModule('/src/features/workbench/hooks/rightpanel/useWorkbenchUploads.ts')
  recordsMod = await server.ssrLoadModule('/src/features/workbench/components/console/consoleRecords.ts')
  useRecordsMod = await server.ssrLoadModule('/src/features/workbench/hooks/rightpanel/useConsoleRecords.ts')
  creationStoreMod = await server.ssrLoadModule('/src/features/chat/services/creationTurnsStore.ts')
})

after(async () => {
  apiMod?.installStudioHttpApi(null)
  await server?.close()
})

const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')

function sseResponse(chunks) {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } })
}

/* ------------------------------------------------------------------ */
/* 1. 标准任务 SSE 流对齐后端（taskEvents.ts）                          */
/* ------------------------------------------------------------------ */

test('taskEvents: fetchHistory 请求 /events/snapshot 并按 seq > afterSeq 过滤，且兼容裸 TaskEvent 帧', async () => {
  const getCalls = []
  const received = []
  const http = {
    config: { streamIdleTimeoutMs: 5000, streamReconnectLimit: 1, streamStableMs: 1000, resyncLimit: 200 },
    get: async (path) => {
      getCalls.push(path)
      if (path === '/tasks/t1') return { id: 't1', status: 'running' }
      if (path === '/tasks/t1/events/snapshot') {
        return {
          items: [
            // TaskEventResponse 不带 taskId，前端应补齐并按 afterSeq 过滤
            { id: 'e1', seq: 1, kind: 'accepted', status: 'queued', message: '已受理' },
            { id: 'e2', seq: 2, kind: 'progress', status: 'running', message: '生成中' },
          ],
        }
      }
      throw new Error(`unexpected GET ${path}`)
    },
    openEventStream: async () => sseResponse([
      `id: 3\nevent: progress\ndata: ${JSON.stringify({ id: 'e3', taskId: 't1', seq: 3, kind: 'progress', status: 'running', message: '渲染中' })}\n\n`,
      `id: 4\nevent: complete\ndata: ${JSON.stringify({ id: 'e4', taskId: 't1', seq: 4, kind: 'complete', status: 'completed', message: '完成' })}\n\n`,
    ]),
  }

  const handle = taskEventsMod.openTaskEventStream(
    http,
    't1',
    { onEvent: (ev) => received.push(ev) },
    { sinceSeq: 1 },
  )
  const finalStatus = await handle.finished
  assert.equal(finalStatus, 'completed')
  assert.ok(getCalls.includes('/tasks/t1/events/snapshot'), '历史补齐走 /events/snapshot')
  assert.ok(!getCalls.some((p) => p.includes('/events/history')), '不再请求不存在的 /events/history')
  assert.deepEqual(received.map((e) => e.seq), [2, 3, 4])
  assert.equal(received[0].taskId, 't1')
})

test('taskEvents: 兼容后端扁平 { message } 错误帧', async () => {
  const errors = []
  const http = {
    config: { streamIdleTimeoutMs: 5000, streamReconnectLimit: 1, streamStableMs: 1000, resyncLimit: 200 },
    get: async () => ({ id: 't2', status: 'running' }),
    openEventStream: async () => sseResponse([
      'event: error\ndata: {"message":"数据库连接中断"}\n\n',
    ]),
  }
  const handle = taskEventsMod.openTaskEventStream(http, 't2', { onError: (e) => errors.push(e) })
  const status = await handle.finished
  assert.equal(status, null)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].message, '数据库连接中断')
})

/* ------------------------------------------------------------------ */
/* 2. ask 防双发竞态 + 提问卡作答跳过残留批注校验                       */
/* ------------------------------------------------------------------ */

test('useWorkbenchSubmit: ask 分支等待 submitCreation 被受理并写入运行态后再返回', async () => {
  let resolvePost
  const postPromise = new Promise((r) => { resolvePost = r })
  const studio = fakeStudio({
    'http.post': async (_path, body) => {
      await postPromise
      return {
        projectId: 'p-ask-race',
        requestId: body.requestId,
        sessionId: 's-ask',
        userMessageId: body.userMessageId,
        state: 'running',
        phase: 'analyzing',
        result: null,
        error: null,
        createdAt: new Date().toISOString(),
      }
    },
    'http.get': async (_path) => ({
      projectId: 'p-ask-race',
      requestId: 'done',
      sessionId: 's-ask',
      userMessageId: 'u-ask-1',
      state: 'awaiting_info',
      phase: 'done',
      result: { state: 'awaiting_info', reply: '回答完成', agentMs: 100, resources: [] },
      error: null,
      createdAt: new Date().toISOString(),
    }),
  })
  apiMod.installStudioHttpApi(studio.client)

  const setRealModifyError = stateSpy('')
  const args = {
    projectId: 'p-ask-race',
    boundSessionId: 's-ask',
    currentSession: { id: 's-ask', origin: 'server' },
    ensureBoundSession: spy(async () => ({ sessionId: 's-ask' })),
    sessionDraft: { draft: { text: '第一个问题', intentAction: 'query', targetSnapshot: null, attachments: [] }, updateDraft: spy() },
    references: [],
    setRealModifyError,
    submissionEngine: { harness: 'dsh-sdk', model: 'm1' },
    chat: { appendMessage: spy(), addUserMessage: spy(() => 'u-ask-1') },
    threads: {
      sendMessage: spy(async () => ({ id: 'u-ask-1', sessionId: 's-ask', role: 'user', text: '第一个问题' })),
      loadMessages: spy(async () => {}),
    },
  }

  let finished = false
  const pending = submitMod.executeWorkbenchSubmit(args, '第一个问题').then((ok) => {
    finished = true
    return ok
  })

  // 等待 sendMessage 完成并进入 submitCreation 的 POST
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(finished, false, 'POST 未受理前不应提前解除提交锁')

  resolvePost()
  const ok = await pending
  assert.equal(ok, true)
  const snap = creationStoreMod.creationSnapshot('p-ask-race')
  assert.ok(snap.jobs.some((j) => j.userMessageId === 'u-ask-1' && j.state === 'running'), '返回前运行态已写入 creationTurnsStore')
})

test('useWorkbenchSubmit: ask 在 POST 立即返回 409 project_busy 时返回 false 并写入错误', async () => {
  const busyErr = errorsMod.ApiError.fromResponse(409, { error: { code: 'project_busy', message: '当前项目已有运行中的制作任务' } }, null)
  const studio = fakeStudio({
    'http.post': async () => { throw busyErr },
    'http.get': async () => { throw errorsMod.ApiError.fromResponse(404, { error: { code: 'not_found', message: 'not found' } }, null) },
  })
  apiMod.installStudioHttpApi(studio.client)
  const setRealModifyError = stateSpy('')
  const args = {
    projectId: 'p-ask-409',
    boundSessionId: 's-409',
    currentSession: { id: 's-409', origin: 'server' },
    ensureBoundSession: spy(async () => ({ sessionId: 's-409' })),
    sessionDraft: { draft: { text: '撞锁问题', intentAction: 'query', targetSnapshot: null, attachments: [] }, updateDraft: spy() },
    references: [],
    setRealModifyError,
    submissionEngine: { harness: 'dsh-sdk' },
    chat: { appendMessage: spy(), addUserMessage: spy(() => 'u-409') },
    threads: {
      sendMessage: spy(async () => ({ id: 'u-409', sessionId: 's-409', role: 'user', text: '撞锁问题' })),
      loadMessages: spy(async () => {}),
    },
  }

  const ok = await submitMod.executeWorkbenchSubmit(args, '撞锁问题')
  assert.equal(ok, false)
  assert.match(setRealModifyError.value, /运行中/)
})

test('useWorkbenchSubmit: skipTargetValidation 跳过草稿残留的多元素/轨道批注格式校验', async () => {
  const submitRealModify = spy(async () => true)
  const setRealModifyError = stateSpy('')
  const args = {
    projectId: 'p-skip',
    boundSessionId: 's-skip',
    currentSession: { id: 's-skip', origin: 'server' },
    adjustPendingConfirm: true,
    aiModifyTargetCapability: { allowed: true },
    spanModifyCapability: { allowed: true },
    sessionDraft: {
      draft: {
        text: '',
        intentAction: 'modify',
        targetSnapshot: {
          scope: 'selection',
          label: '2 处批注',
          sourceNotes: {
            entries: [
              { projectId: 'p-skip', src: 'src/A.tsx:1:1', fileHash: 'h1', sourceHash: 'sh1', baseVersion: 1 },
              { projectId: 'p-skip', src: 'src/B.tsx:2:1', fileHash: 'h2', sourceHash: 'sh1', baseVersion: 1 },
            ],
          },
        },
      },
      updateDraft: spy(),
    },
    targetEvaluation: {
      status: 'valid_annotations',
      live: false,
      sourceHash: 'sh1',
      frames: [],
      scopes: [{ kind: 'range', baseVersion: 1 }, { kind: 'range', baseVersion: 1 }],
    },
    references: [],
    setRealModifyError,
    submissionEngine: { harness: 'dsh-sdk' },
    submitRealModify,
    submitTimeSpan: spy(async () => true),
  }

  // 不带 skipTargetValidation 时，普通答复文本会被多元素批注格式拦截
  const blocked = await submitMod.executeWorkbenchSubmit(args, '选择方案 A')
  assert.equal(blocked, false)
  assert.ok(setRealModifyError.value.length > 0)
  assert.equal(submitRealModify.calls.length, 0)

  // 带 skipTargetValidation: true 时直接放行提交
  setRealModifyError('')
  const allowed = await submitMod.executeWorkbenchSubmit(args, '选择方案 A', undefined, { skipTargetValidation: true })
  assert.equal(allowed, true)
  assert.equal(submitRealModify.calls.length, 1)
  assert.equal(submitRealModify.calls[0][0], '选择方案 A')
})

/* ------------------------------------------------------------------ */
/* 3. RightPanel: 不卸载对话区、切会话清状态、提问卡防重入、accept     */
/* ------------------------------------------------------------------ */

test('RightPanel: 保持对话区挂载、切会话清状态、提问卡防重入并补全 accept 7 种格式', () => {
  const rp = src('features/workbench/components/RightPanel.tsx')
  assert.throws(() => src('features/workbench/components/rightpanel/ModifySettingsPanel.tsx'), /ENOENT/, '零引用的过时 ModifySettingsPanel 组件文件已删除')
  assert.match(rp, /sendingQuestion = sendingQuestionState\.active && sendingQuestionState\.sessionId === activeSidKey/, 'sendingQuestion 随会话派生，切会话立即清零')
  assert.match(rp, /lastSubmitted\.current = null[\s\S]*typedSinceSubmit\.current = false[\s\S]*sendingQuestionRef\.current = false/, '切会话重置引用状态防串味')
  assert.match(rp, /handleThreadSend[\s\S]*sendingQuestion[\s\S]*uploadBusy[\s\S]*onSubmit\(clean,\s*\{\s*skipTargetValidation:\s*true\s*\}\)/, '提问卡作答防重入并跳过残留批注拦截')
  assert.match(rp, /audio\/flac,audio\/ogg,audio\/aac,\.flac,\.ogg,\.aac,\.srt,\.lrc,\.md,\.txt/, 'input accept 对齐后端 7 种新增格式')
  assert.match(rp, /engineStatusLabel=\{engineStatusLabel\}/, 'RightPanel 将选中引擎不可用状态传给 EmbeddedComposer')
})

/* ------------------------------------------------------------------ */
/* 4. 附件大小预检 + errors.ts 413 映射                                */
/* ------------------------------------------------------------------ */

test('useWorkbenchUploads: 按扩展名预检单文件大小与 256 MiB 总量，超限不发起上传', async () => {
  const MiB = 1024 * 1024
  const uploaded = []
  const notices = []

  const res = await uploadsMod.runScopedUploadBatch({
    items: [
      { file: { name: 'big-media.mp4', type: 'video/mp4', size: 65 * MiB } },
      { file: { name: 'big-doc.md', type: 'text/markdown', size: 5 * MiB } },
      { file: { name: 'big-sub.srt', type: '', size: 3 * MiB } },
      { file: { name: 'ok-sub.lrc', type: '', size: 1 * MiB } },
      { file: { name: 'ok-doc.txt', type: 'text/plain', size: 2 * MiB } },
    ],
    existingUploadCount: 0,
    pendingForScope: 0,
    originScope: { projectId: 'p1', sessionId: 's1' },
    isScopeStillActive: () => true,
    uploadAttachment: async (f) => {
      uploaded.push(f.name)
      return { fileId: `id-${f.name}`, mimeType: f.type || 'text/plain' }
    },
    onPendingDelta: () => {},
    onAdd: () => {},
    onNotice: (msg) => notices.push(msg),
  })

  assert.deepEqual(res, { ok: 2, failed: 3, dropped: 0, ids: ['upload:id-ok-sub.lrc', 'upload:id-ok-doc.txt'] })
  assert.deepEqual(uploaded, ['ok-sub.lrc', 'ok-doc.txt'])
  assert.ok(notices.some((m) => m.includes('big-media.mp4') && m.includes('64 MiB')))
  assert.ok(notices.some((m) => m.includes('big-doc.md') && m.includes('4 MiB')))
  assert.ok(notices.some((m) => m.includes('big-sub.srt') && m.includes('2 MiB')))

  // 合计总量 > 256 MiB 拦截
  const totalNotices = []
  const totalUploaded = []
  const totalRes = await uploadsMod.runScopedUploadBatch({
    items: [
      { file: { name: 'clip1.mp4', type: 'video/mp4', size: 50 * MiB } },
      { file: { name: 'clip2.mp4', type: 'video/mp4', size: 50 * MiB } },
    ],
    existingUploadCount: 2,
    pendingForScope: 0,
    existingUploadBytes: 180 * MiB,
    pendingBytesForScope: 0,
    originScope: { projectId: 'p1', sessionId: 's1' },
    isScopeStillActive: () => true,
    uploadAttachment: async (f) => {
      totalUploaded.push(f.name)
      return { fileId: `id-${f.name}`, mimeType: f.type }
    },
    onPendingDelta: () => {},
    onAdd: () => {},
    onNotice: (msg) => totalNotices.push(msg),
  })

  assert.deepEqual(totalRes, { ok: 1, failed: 1, dropped: 0, ids: ['upload:id-clip1.mp4'] })
  assert.deepEqual(totalUploaded, ['clip1.mp4'])
  assert.ok(totalNotices.some((m) => m.includes('clip2.mp4') && m.includes('256 MiB')))
})

test('errors.apiErrorFromDetail: 未知 code + 413 回退到 payload_too_large 而不是 internal_error', () => {
  const err1 = errorsMod.apiErrorFromDetail({ code: 'file_too_large', message: '单文件超过 64MB' }, 413)
  assert.equal(err1.code, 'payload_too_large')
  assert.equal(err1.details?.rawCode, 'file_too_large')
  assert.equal(errorsMod.userMessageForError(err1), '单文件超过 64MB')

  const err2 = errorsMod.apiErrorFromDetail({ code: 'upload_too_large', message: '上传总大小超限' }, 413)
  assert.equal(err2.code, 'payload_too_large')
  assert.equal(err2.details?.rawCode, 'upload_too_large')

  const errNoStatus = errorsMod.apiErrorFromDetail({ code: 'unknown_sse_code', message: 'boom' }, null)
  assert.equal(errNoStatus.code, 'internal_error')
})

/* ------------------------------------------------------------------ */
/* 5. 记录页签：跨会话回原对话、耗时兜底、白话失败、停止按钮与 cancelled */
/* ------------------------------------------------------------------ */

test('consoleRecords: 跨会话保留 sessionId 且不误匹配当前会话消息；耗时兜底 agentMs/renderMs；白话失败含工作稿保留', () => {
  const creation = [
    {
      requestId: 'req-other',
      sessionId: 'sess-A',
      userMessageId: 'msg-1',
      state: 'edited',
      result: { agentMs: 4200, renderMs: 1800, reply: '跨会话修改' },
      createdAt: '2026-11-26T06:00:00Z',
    },
    {
      requestId: 'req-fail',
      sessionId: 'sess-B',
      userMessageId: 'msg-2',
      state: 'failed',
      error: '等待 Agent 完成超时（180 秒）',
      errorCode: 'agent_timeout',
      draftKept: true,
      result: null,
      createdAt: '2026-11-26T06:05:00Z',
      updatedAt: '2026-11-26T06:08:00Z',
    },
    {
      requestId: 'req-cancel',
      sessionId: 'sess-B',
      userMessageId: 'msg-3',
      state: 'cancelled',
      error: '制作已取消，已写入的工程更改仍保留',
      result: null,
      createdAt: '2026-11-26T06:10:00Z',
    },
  ]
  const renders = [
    {
      requestId: 'ren-1',
      state: 'rendered',
      result: { version: 4, renderMs: 9500 },
      createdAt: '2026-11-26T06:12:00Z',
    },
  ]
  const activeMessages = [
    { id: 'msg-1', sessionId: 'sess-B', role: 'user', text: '当前会话同名消息不应串入 sess-A' },
    { id: 'msg-3', sessionId: 'sess-B', role: 'user', text: '被取消的那轮要求' },
  ]
  const items = recordsMod.buildRecords(creation, renders, [], activeMessages, 'sess-B')
  const byId = Object.fromEntries(items.map((it) => [it.id, it]))

  // 跨会话任务：保留 sessionId 与 userMessageId，但 title 不误用当前会话消息
  assert.equal(byId['creation:req-other'].sessionId, 'sess-A')
  assert.equal(byId['creation:req-other'].userMessageId, 'msg-1')
  assert.equal(byId['creation:req-other'].title, '跨会话修改')
  assert.equal(byId['creation:req-other'].durationMs, 6000)

  // 失败任务：updatedAt 耗时 + describeFailure 白话原因含工作稿已保留
  assert.equal(byId['creation:req-fail'].durationMs, 180_000)
  assert.match(byId['creation:req-fail'].failure.text, /3 分钟还没完成/)
  assert.match(byId['creation:req-fail'].failure.text, /保留在工作稿里/)

  // 已停止任务：rawState === 'cancelled'，保留 prompt 供重新编辑，且不挂错误详情
  assert.equal(byId['creation:req-cancel'].rawState, 'cancelled')
  assert.equal(byId['creation:req-cancel'].prompt, '被取消的那轮要求')
  assert.equal(byId['creation:req-cancel'].detail, null)
  assert.equal(byId['creation:req-cancel'].failure, null)

  // 出片任务：兜底 result.renderMs
  assert.equal(byId['render:ren-1'].durationMs, 9500)
})

test('useConsoleRecords.stopConsoleRecord: 按 kind 真实调用创作/出片取消端点；RecordPanel 支持停止与 cancelled 重新编辑', async () => {
  const postPaths = []
  const studio = fakeStudio({
    'http.post': async (path) => {
      postPaths.push(path)
      if (path.includes('/creation-jobs/')) {
        return { projectId: 'p-stop', requestId: 'c1', state: 'cancelled', phase: 'done', result: null, error: null, createdAt: '' }
      }
      return { projectId: 'p-stop', requestId: 'r1', state: 'cancelled', result: null, errorCode: null, error: null }
    },
  })
  apiMod.installStudioHttpApi(studio.client)

  await useRecordsMod.stopConsoleRecord('p-stop', { kind: 'creation', requestId: 'c1' })
  await useRecordsMod.stopConsoleRecord('p-stop', { kind: 'render', requestId: 'r1' })

  assert.ok(postPaths.some((p) => p === '/projects/p-stop/creation-jobs/c1/cancel'))
  assert.ok(postPaths.some((p) => p === '/projects/p-stop/render-jobs/r1/cancel'))

  const panelSrc = src('features/workbench/components/console/RecordPanel.tsx')
  assert.match(panelSrc, /onRevealRound!\(it\.userMessageId!,\s*it\.sessionId\)/)
  assert.match(panelSrc, /it\.rawState === 'cancelled'/)
  assert.match(panelSrc, /cancelRecord\(it\)/)
  const consoleSrc = src('features/workbench/components/console/WorkbenchConsole.tsx')
  assert.match(consoleSrc, /onRevealRound:\s*\(roundId:\s*string,\s*sessionId\?:\s*string \| null\)\s*=>\s*void/)
  assert.match(consoleSrc, /activeSessionId=\{boundSessionId \?\? currentSession\?\.id \?\? null\}/)
})

/* ------------------------------------------------------------------ */
/* 6. 引擎可用态 + SSE 渲染态防重连 + ResourcePicker + CheckpointDrawer */
/* ------------------------------------------------------------------ */

test('creationTurnsStore: job.phase === rendering 时不再打开/重连进度 SSE', async () => {
  assert.equal(
    creationStoreMod.needsProgressStream([{ requestId: 'r1', sessionId: 's1', state: 'running', phase: 'rendering' }], 's1'),
    false,
  )
  assert.equal(
    creationStoreMod.needsProgressStream([{ requestId: 'r1', sessionId: 's1', state: 'running', phase: 'editing' }], 's1'),
    true,
  )

  const openStreamCalls = []
  apiMod.installStudioHttpApi({
    config: { streamIdleTimeoutMs: 5000 },
    http: {
      get: async () => ([{
        requestId: 'ren-phase-1',
        sessionId: 's-ren',
        userMessageId: 'u-1',
        state: 'running',
        phase: 'rendering',
        result: null,
        error: null,
        createdAt: new Date().toISOString(),
      }]),
      openEventStream: async (path) => {
        openStreamCalls.push(path)
        return sseResponse([])
      },
    },
    workflowContext: {
      creationProgress: async () => null,
    },
  })

  const unsub = creationStoreMod.watchCreation('p-render-no-sse', 's-ren', () => {})
  try {
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(openStreamCalls.length, 0, 'rendering 阶段不应打开无事件的 creation-progress SSE')
  } finally {
    unsub()
    apiMod.installStudioHttpApi(null)
  }
})

test('library.ts & ResourcePicker: 透传 signal，参考片改为单页查询（limit: 40 + q）', async () => {
  const calls = []
  const fakeHttp = {
    url: (p) => `http://localhost:8080/api${p}`,
    get: async (path, opts) => {
      calls.push({ path, opts })
      if (path.includes('/segments')) return []
      return { items: [], nextCursor: null }
    },
    getWithMeta: async () => ({ data: [], etag: null }),
    post: async () => ({}),
    patch: async () => ({}),
    del: async () => undefined,
  }
  const lib = libraryMod.createLibraryResource(fakeHttp)
  const ac = new AbortController()
  await lib.reference.listVideos({ q: '霓虹' }, { signal: ac.signal })
  await lib.reference.listSegments({ videoId: 'v1' }, { signal: ac.signal })
  await lib.fx.listTechniques({ limit: 40, q: '粒子' }, { signal: ac.signal })
  await lib.referenceVideos.listVideos({ limit: 40, q: '霓虹' }, { signal: ac.signal })

  assert.equal(calls.length, 4)
  for (const call of calls) {
    assert.equal(call.opts.signal, ac.signal, `${call.path} 应透传 AbortSignal`)
  }

  const pickerSrc = src('features/workbench/components/ResourcePicker.tsx')
  assert.match(pickerSrc, /referenceVideos\.listVideos\(\{\s*cursor,\s*limit,\s*q\s*\},\s*\{\s*signal\s*\}\)/)
  assert.match(pickerSrc, /fx\.listTechniques\(\{\s*cursor,\s*limit,\s*q\s*\},\s*\{\s*signal\s*\}\)/)
  assert.match(pickerSrc, /reference\.listSegments\(\{\s*videoId:\s*activeVideo\s*\},\s*\{\s*signal\s*\}\)/)
  assert.doesNotMatch(pickerSrc, /api\.library\.reference\.listVideos\(\)/, '参考片不再循环翻 200 页')
})

test('CheckpointDrawer: 仅在存在 safetyCheckpointId / safetyId 时提示当前现场已保留', () => {
  const ckpSrc = src('features/chat/components/CheckpointDrawer.tsx')
  assert.match(ckpSrc, /const res = await studioHttpApi\(\)\.checkpoints\.revert\(projectId,\s*cpId\)/)
  assert.match(ckpSrc, /response\?\.safetyCheckpointId\?\.trim\(\)\s*\|\|\s*response\?\.safetyId\?\.trim\(\)/)
  assert.match(ckpSrc, /已回退到该轮修改前（当前现场已自动保留为撤销检查点）/)
  assert.match(ckpSrc, /已恢复到该检查点（未能记录本次撤销点）/)
  assert.match(ckpSrc, /setFeedback\(revertFeedbackMessage\(res\)\)/)
})

test('useComposerEngine & BottomTray: 导出当前选中引擎状态文案，BottomTray 不硬编码 deepseek', () => {
  const hookSrc = src('features/workbench/hooks/rightpanel/useComposerEngine.ts')
  assert.match(hookSrc, /engineStatusLabel/)
  assert.match(hookSrc, /AVAILABILITY_LABEL/)

  const traySrc = src('features/workbench/components/BottomTray.tsx')
  assert.match(traySrc, /resolveEngineSelection\(trayProbe,\s*selection\)/)
  assert.doesNotMatch(traySrc, /'deepseek'/)
})
