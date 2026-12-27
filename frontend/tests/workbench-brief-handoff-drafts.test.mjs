import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { installBrowserGlobals, spy, startViteForModules } from './support/fake-studio.mjs'

let server
let apiMod
let errorsMod
let draftsPanelMod
let uploadsMod
let homeMod
let workflowMod
let botRunnerMod

before(async () => {
  installBrowserGlobals()
  server = await startViteForModules()
  apiMod = await server.ssrLoadModule('/src/api/index.ts')
  errorsMod = await server.ssrLoadModule('/src/api/errors.ts')
  draftsPanelMod = await server.ssrLoadModule('/src/features/workflow/components/WorkflowDraftsPanel.tsx')
  uploadsMod = await server.ssrLoadModule('/src/features/workbench/hooks/rightpanel/useWorkbenchUploads.ts')
  homeMod = await server.ssrLoadModule('/src/features/home/Home.tsx')
  workflowMod = await server.ssrLoadModule('/src/features/workflow/Workflow.tsx')
  botRunnerMod = await server.ssrLoadModule('/src/features/bots/services/botRunner.ts')
})

after(async () => {
  apiMod?.installStudioHttpApi(null)
  await server?.close()
})

const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')

/* ------------------------------------------------------------------ */
/* 1. WorkflowDraftsPanel: 错误分流（400/409 四种码）与 decisions 配置 */
/* ------------------------------------------------------------------ */

test('WorkflowDraftsPanel.classifyDraftError 准确区分 400/409 四种业务码与通用错误', () => {
  const { ApiError } = errorsMod
  const { classifyDraftError } = draftsPanelMod

  const uninit = ApiError.fromResponse(400, { error: { code: 'workflow_not_initialized', message: '尚未初始化' } }, null)
  assert.deepEqual(
    { kind: classifyDraftError(uninit).kind, code: classifyDraftError(uninit).code, httpStatus: classifyDraftError(uninit).httpStatus },
    { kind: 'workflow_not_initialized', code: 'workflow_not_initialized', httpStatus: 400 },
  )

  const busy = ApiError.fromResponse(409, { error: { code: 'project_busy', message: '正在制作' } }, null)
  assert.deepEqual(
    { kind: classifyDraftError(busy).kind, code: classifyDraftError(busy).code, httpStatus: classifyDraftError(busy).httpStatus },
    { kind: 'project_busy', code: 'project_busy', httpStatus: 409 },
  )

  const conflict = ApiError.fromResponse(409, { error: { code: 'draft_conflict', message: '已被修改' } }, null)
  assert.deepEqual(
    { kind: classifyDraftError(conflict).kind, code: classifyDraftError(conflict).code, httpStatus: classifyDraftError(conflict).httpStatus },
    { kind: 'draft_conflict', code: 'draft_conflict', httpStatus: 409 },
  )

  const unsafe = ApiError.fromResponse(409, { error: { code: 'draft_unsafe', message: '符号链接' } }, null)
  assert.deepEqual(
    { kind: classifyDraftError(unsafe).kind, code: classifyDraftError(unsafe).code, httpStatus: classifyDraftError(unsafe).httpStatus },
    { kind: 'draft_unsafe', code: 'draft_unsafe', httpStatus: 409 },
  )

  const genericConflict = ApiError.fromResponse(409, { error: { code: 'conflict', message: '其他冲突' } }, null)
  assert.equal(classifyDraftError(genericConflict).kind, 'generic')

  const serverErr = ApiError.fromResponse(500, { error: { code: 'internal_error', message: 'boom' } }, null)
  assert.equal(classifyDraftError(serverErr).kind, 'generic')

  assert.equal(classifyDraftError({ code: 'draft_unsafe', status: 409 }).kind, 'draft_unsafe')
  assert.equal(classifyDraftError({ details: { rawCode: 'project_busy' }, httpStatus: 409 }).kind, 'project_busy')
})

test('WorkflowDraftsPanel 配置含 decisions tab 且读写阶段按错误类型分流', () => {
  const { DRAFT_NAMES, DRAFT_META } = draftsPanelMod
  assert.deepEqual([...DRAFT_NAMES], ['lookdev-brief', 'film-plan', 'decisions'])
  assert.equal(DRAFT_META.decisions.title, '关键决定')
  assert.equal(DRAFT_META.decisions.filename, 'decisions.md')

  const panelSrc = src('features/workflow/components/WorkflowDraftsPanel.tsx')
  assert.match(panelSrc, /Promise\.allSettled/)
  assert.match(panelSrc, /api\.getDraft\(projectId,\s*'decisions'\)/)
  assert.match(panelSrc, /tone:\s*'info'[\s\S]*title:\s*'项目尚未初始化原始需求'/)
  assert.match(panelSrc, /kind:\s*'draft_unsafe'[\s\S]*tone:\s*'warn'/)
  assert.match(panelSrc, /slot\.errorKind === 'draft_conflict'\s*\?\s*\{\s*label:\s*'仅更新 sha256/)
  assert.match(panelSrc, /classified\.kind === 'project_busy'[\s\S]*errorTone = 'warn'/)
  assert.match(panelSrc, /classified\.kind === 'draft_unsafe'[\s\S]*errorTone = 'error'[\s\S]*符号链接/)
  assert.match(panelSrc, /if \(event\.target === event\.currentTarget\) requestClose\(\)/)

  const editorCss = src('features/workflow/styles/workflow-editor.css')
  assert.match(editorCss, /\.wfe-drafts-overlay\s*\{[^}]*display:\s*grid;[^}]*place-items:\s*center;/s)
  assert.doesNotMatch(editorCss, /\.wfe-drafts-overlay\s*\{[^}]*justify-content:\s*flex-end/s)
  assert.match(editorCss, /\.wfe-drafts-panel\s*\{[^}]*border-radius:\s*16px;/s)

  const assetsCss = src('features/assets/styles/myassets/library.css')
  assert.match(assetsCss, /\.mya-library dialog\.mya-inspector\s*\{[^}]*inset:\s*0;[^}]*margin:\s*auto;[^}]*border-radius:\s*16px;/s)
})

/* ------------------------------------------------------------------ */
/* 2. BriefDrawer & useProjectBrief: 原文完整性告警                    */
/* ------------------------------------------------------------------ */

test('useProjectBrief 并行拉取 workflowContext.state，BriefDrawer 仅在 suspect 时展示告警', () => {
  const recordsSrc = src('features/workbench/hooks/rightpanel/useConsoleRecords.ts')
  assert.match(recordsSrc, /studioHttpApi\(\)\.workflowContext\.state\(projectId\)\.catch\(\(\)\s*=>\s*null\)/)
  assert.match(recordsSrc, /originalIntegrity:/)
  assert.match(recordsSrc, /originalIntegrityReasons:/)

  const drawerSrc = src('features/workbench/components/console/BriefDrawer.tsx')
  assert.match(drawerSrc, /wb-brief-body[\s\S]*brief\.originalIntegrity === 'suspect'[\s\S]*<NoticeBanner[\s\S]*tone="warn"/)
  assert.match(drawerSrc, /brief\.originalIntegrityReasons\.join/)
})

/* ------------------------------------------------------------------ */
/* 3. useWorkbenchUploads: dropped 裁切计数语义                        */
/* ------------------------------------------------------------------ */

test('runScopedUploadBatch 返回准确的 dropped 裁切数量，并与 failed（不支持/上传失败）分离', async () => {
  const { runScopedUploadBatch } = uploadsMod

  // 已有 5 个，再传 3 个合法图片：只接受 1 个，裁切 2 个
  const notices1 = []
  const uploaded1 = []
  const res1 = await runScopedUploadBatch({
    items: [
      { file: { name: 'a.png', type: 'image/png' } },
      { file: { name: 'b.png', type: 'image/png' } },
      { file: { name: 'c.png', type: 'image/png' } },
    ],
    existingUploadCount: 5,
    pendingForScope: 0,
    originScope: { projectId: 'p1', sessionId: 's1' },
    isScopeStillActive: () => true,
    uploadAttachment: async (f) => { uploaded1.push(f.name); return { fileId: `id-${f.name}`, mimeType: f.type } },
    onPendingDelta: () => {},
    onAdd: () => {},
    onNotice: (msg) => notices1.push(msg),
  })
  assert.deepEqual(res1, { ok: 1, failed: 0, dropped: 2, ids: ['upload:id-a.png'] })
  assert.deepEqual(uploaded1, ['a.png'])
  assert.ok(notices1.some((m) => m.includes('最多带 6 个')))

  // 已有 5 个，传 1 个不支持 + 2 个合法图片：failed=1、dropped=1、ok=1
  const res2 = await runScopedUploadBatch({
    items: [
      { file: { name: 'bad.exe', type: 'application/octet-stream' } },
      { file: { name: 'ok1.png', type: 'image/png' } },
      { file: { name: 'ok2.png', type: 'image/png' } },
    ],
    existingUploadCount: 5,
    pendingForScope: 0,
    originScope: { projectId: 'p1', sessionId: 's1' },
    isScopeStillActive: () => true,
    uploadAttachment: async (f) => ({ fileId: `id-${f.name}`, mimeType: f.type }),
    onPendingDelta: () => {},
    onAdd: () => {},
    onNotice: () => {},
  })
  assert.deepEqual(res2, { ok: 1, failed: 1, dropped: 1, ids: ['upload:id-ok1.png'] })

  // 已满 6 个，全部裁切：不发起上传，dropped=2
  const uploadSpy = spy(async () => ({ fileId: 'x', mimeType: 'image/png' }))
  const res3 = await runScopedUploadBatch({
    items: [
      { file: { name: 'x1.png', type: 'image/png' } },
      { file: { name: 'x2.png', type: 'image/png' } },
    ],
    existingUploadCount: 6,
    pendingForScope: 0,
    originScope: { projectId: 'p1', sessionId: 's1' },
    isScopeStillActive: () => true,
    uploadAttachment: uploadSpy,
    onPendingDelta: () => {},
    onAdd: () => {},
    onNotice: () => {},
  })
  assert.deepEqual(res3, { ok: 0, failed: 0, dropped: 2, ids: [] })
  assert.equal(uploadSpy.calls.length, 0)
})

/* ------------------------------------------------------------------ */
/* 4. RightPanel: 首页交接 failed/dropped、纯附件提示与 .catch 清理    */
/* ------------------------------------------------------------------ */

test('RightPanel 首页交接处理 failed/dropped、纯附件提示与 .catch 清理', () => {
  const rpSrc = src('features/workbench/components/RightPanel.tsx')
  assert.match(rpSrc, /addUploadItems\([\s\S]*?\)\.then\(\(\{\s*failed,\s*dropped,\s*ids\s*\}\)\s*=>/)
  assert.match(rpSrc, /if\s*\(failed > 0 \|\| dropped > 0\)/)
  assert.match(rpSrc, /transfer\.files\.length > 0[\s\S]*onNotice\?\.\('附件已上传，请补充制作要求后发送。'\)/)
  assert.match(rpSrc, /\.catch\(\(\)\s*=>\s*\{[\s\S]*activeHomeTransferRef\.current = null/)
})

/* ------------------------------------------------------------------ */
/* 5. Home / App / Workflow: reasoningEffort、homeTransfer 与 workflowLaunch */
/* ------------------------------------------------------------------ */

test('Home.resolveEffectiveReasoningEffort 按模型目录收敛档位，不支持时清空', () => {
  const { resolveEffectiveReasoningEffort } = homeMod
  const models = [
    { id: 'm-tiered', reasoningEfforts: ['medium', 'high'] },
    { id: 'm-none', reasoningEfforts: [] },
    { id: 'm-unknown' },
  ]
  assert.equal(resolveEffectiveReasoningEffort('high', models, 'm-tiered'), 'high')
  assert.equal(resolveEffectiveReasoningEffort('low', models, 'm-tiered'), undefined)
  assert.equal(resolveEffectiveReasoningEffort('high', models, 'm-none'), undefined)
  assert.equal(resolveEffectiveReasoningEffort('high', models, 'm-unknown'), 'high')
  assert.equal(resolveEffectiveReasoningEffort('high', [], 'm-tiered'), 'high')
  assert.equal(resolveEffectiveReasoningEffort('', models, 'm-tiered'), undefined)

  const homeSrc = src('features/home/Home.tsx')
  assert.match(homeSrc, /harness:\s*\{\s*id:\s*string;\s*name:\s*string;\s*model:\s*string;\s*reasoningEffort\?:\s*string\s*\}/)
  assert.match(homeSrc, /setHarnessSelection\(\{\s*model:\s*nextModel,\s*reasoningEffort:\s*nextEffort\s*\}\)/)
})

test('Workflow.resolveWorkflowLaunchId 优先命中 workflowId / 项目绑定，未命中留首页', () => {
  const { resolveWorkflowLaunchId } = workflowMod
  const workflows = [
    { id: 'wf-a', projectId: 'p1' },
    { id: 'wf-b', projectId: 'p1' },
    { id: 'wf-c', projectId: 'p2' },
  ]
  assert.equal(resolveWorkflowLaunchId({ projectId: 'p1', workflowId: 'wf-b' }, workflows, 'wf-a'), 'wf-b')
  assert.equal(resolveWorkflowLaunchId({ projectId: 'p1' }, workflows, 'wf-b'), 'wf-b')
  assert.equal(resolveWorkflowLaunchId({ projectId: 'p1' }, workflows, 'wf-missing'), null)
  assert.equal(resolveWorkflowLaunchId({ projectId: 'p2' }, workflows, null), 'wf-c')
  assert.equal(resolveWorkflowLaunchId({ projectId: 'p1' }, workflows, null), null, '多张普通图没有默认时不猜测目标')
  assert.equal(resolveWorkflowLaunchId({ projectId: 'p2', workflowId: 'wf-a' }, workflows, null), null, '不打开其他项目的图')
  assert.equal(resolveWorkflowLaunchId({ projectId: 'p-none' }, workflows, null), null)
  assert.equal(resolveWorkflowLaunchId(null, workflows, 'wf-a'), null)

  const appSrc = src('app/App.tsx')
  assert.match(appSrc, /reasoningEffort:\s*payload\.harness\.reasoningEffort/)
  assert.match(appSrc, /if\s*\(view !== 'production' && homeTransfer\)\s*setHomeTransfer\(null\)/)
  assert.match(appSrc, /const \[workflowLaunch, setWorkflowLaunch\] = useState<WorkflowLaunch\s*\|\s*null>\(null\)/)
  assert.match(appSrc, /if\s*\(view !== 'methods' && workflowLaunch\)\s*setWorkflowLaunch\(null\)/)
  assert.match(appSrc, /onOpenWorkflow=\{\(target(?::\s*\{[^}]*\})?\)\s*=>/)
  assert.match(appSrc, /<Workflow\s+launch=\{workflowLaunch\}[\s\S]*onLaunchConsumed=\{\(\)\s*=>\s*setWorkflowLaunch\(null\)\}/)

  const wfSrc = src('features/workflow/Workflow.tsx')
  assert.match(src('features/workbench/Workbench.tsx'), /onOpenWorkflow\(\{ projectId \}\)/)
  assert.match(wfSrc, /getProjectWorkflowBinding\(request\.projectId\)/)
  assert.match(wfSrc, /loadMissingProjectWorkflow\(request\.projectId, target\)/)
  assert.match(wfSrc, /if\s*\(targetId\)\s*setPage\(\{\s*kind:\s*'editor',\s*id:\s*targetId,\s*step:\s*request\.step,\s*nodeId:\s*request\.nodeId\s*\}\)/)
  assert.match(wfSrc, /onLaunchConsumedRef\.current\?\.\(\)/)
})

/* ------------------------------------------------------------------ */
/* 6. botRunner: draft_unsafe 友好错误映射                             */
/* ------------------------------------------------------------------ */

test('botRunner 将 draft_unsafe（409）映射为白话提示并拒绝 adoptRun', async () => {
  const { ApiError } = errorsMod
  const { adoptErrorMessage, adoptRun } = botRunnerMod

  const unsafeErr = ApiError.fromResponse(409, { error: { code: 'draft_unsafe', message: 'symlink rejected' } }, null)
  const msg = adoptErrorMessage(unsafeErr)
  assert.match(msg, /符号链接/)
  assert.match(msg, /普通文件/)

  apiMod.installStudioHttpApi({
    workflowContext: {
      getDraft: async () => { throw unsafeErr },
      saveDraft: async () => { throw unsafeErr },
    },
  })
  try {
    await assert.rejects(
      () => adoptRun({
        bot: { id: 'b1', name: '脚本编导', deliverable: '分镜脚本' },
        run: { id: 'r1', projectId: 'p1', state: 'completed', reply: '最终分镜稿' },
      }),
      /符号链接/,
    )
  } finally {
    apiMod.installStudioHttpApi(null)
  }
})
