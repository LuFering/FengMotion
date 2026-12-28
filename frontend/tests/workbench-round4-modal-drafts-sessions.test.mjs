/**
 * 工作台第 4 轮回归：窄窗控制台悬浮窗、会话隔离与发送清理、草稿截图持久化、死组件与 Bot / 会话返回。
 *
 * 能直接跑的模块（引用桶、草稿模型、截图库、草稿迁移、Bot 运行器）做行为测试；
 * 只能跑在 React 里的接线（RightPanel / App / ProjectBotMenu）用源码断言，与仓库既有 round3 测试同一做法。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { after, before, beforeEach, test } from 'node:test'
import { createServer } from 'vite'
import { fakeStudio, spy, stateSpy } from './support/fake-studio.mjs'

/* ── 测试替身：浏览器全局 + 可暂停读取的图片库 ─────────────────── */
const rows = new Map()
const reads = new Map()
let writes = 0

before(async () => {
  const storage = () => {
    const map = new Map()
    return {
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => { map.set(key, String(value)) },
      removeItem: (key) => { map.delete(key) },
      clear: () => map.clear(),
    }
  }
  globalThis.localStorage = storage()
  globalThis.sessionStorage = storage()
  globalThis.window = {
    setInterval: (...a) => setInterval(...a), clearInterval: (id) => clearInterval(id),
    setTimeout: (...a) => setTimeout(...a), clearTimeout: (id) => clearTimeout(id),
    location: { href: 'http://localhost/' },
  }
  // 读取停在事务返回前，让测试精确控制「草稿迁移」与「旧截图读回」的先后。
  globalThis.indexedDB = {
    read(key) {
      const row = structuredClone(rows.get(key))
      return new Promise(resolve => reads.set(key, () => resolve(row)))
    },
    async write(key, row) { writes++; rows.set(key, structuredClone(row)) },
    async remove(key) { rows.delete(key) },
    async clear(matches) {
      for (const key of rows.keys()) if (!matches || matches(key)) rows.delete(key)
    },
  }
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'silent',
    plugins: [{
      name: 'delayed-draft-image-db', enforce: 'pre',
      resolveId(id) { if (id.endsWith('/draftImageDb')) return '\0test:draft-images' },
      load(id) {
        if (id !== '\0test:draft-images') return
        return 'export const {read:readDraftImages, write:writeDraftImages, remove:deleteDraftImages, clear:clearDraftImages} = globalThis.indexedDB'
      },
    }],
  })
  const load = (p) => server.ssrLoadModule(`/src/${p}`)
  api = await load('api/index.ts')
  reviewCtx = await load('features/workbench/hooks/review/useReviewContext.ts')
  draftRefs = await load('features/workbench/model/draftReferences.ts')
  pendingDelivery = await load('features/assets/model/pendingDelivery.ts')
  draftStore = await load('features/chat/model/draft/draftStore.ts')
  draftPersistence = await load('features/chat/model/draft/draftPersistence.ts')
  draftImages = await load('features/chat/model/draft/draftImages.ts')
  boundSession = await load('features/workbench/hooks/session/useBoundSession.ts')
  realModify = await load('features/workbench/hooks/submit/useRealModify.ts')
  filmCorrection = await load('features/workbench/services/submitFilmCorrection.ts')
  harnessesHook = await load('features/harness/hooks/useHarnesses.ts')
  botRunner = await load('features/bots/services/botRunner.ts')
  botStore = await load('features/bots/model/botStore.ts')
})

after(async () => {
  api?.installStudioHttpApi(null)
  await server?.close()
  delete globalThis.localStorage
  delete globalThis.sessionStorage
  delete globalThis.window
  delete globalThis.indexedDB
})

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  rows.clear()
  reads.clear()
  writes = 0
  reviewCtx.resetScopedUploadsForTest()
  filmCorrection.clearFullFilmCorrectionStateForTest()
  api.installStudioHttpApi(null)
})

let server, api, reviewCtx, draftRefs, pendingDelivery, draftStore, draftPersistence, draftImages
let boundSession, realModify, filmCorrection, harnessesHook, botRunner, botStore

const src = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')
const tick = () => new Promise(resolve => setImmediate(resolve))
const bigImage = (letter) => 'data:image/jpeg;base64,' + letter.repeat(9500)
const libraryRef = (id) => ({ id: `asset:${id}`, role: 'context', kind: 'asset', assetId: id, label: `素材${id}` })
const uploadRef = (id) => ({ id: `upload:${id}`, role: 'context', kind: 'upload', fileId: id, name: `${id}.png`, label: `${id}.png` })

async function finishRead(key) {
  reads.get(key)?.()
  await tick()
}

/* ------------------------------------------------------------------ */
/* 1. 窄窗控制台：统一为居中悬浮窗，不再有侧栏抽屉                     */
/* ------------------------------------------------------------------ */

test('CSS 源码契约：≤960px 控制台是居中固定的圆角悬浮窗（避开顶栏），三主题同步，编辑态除外', () => {
  const css = src('features/workbench/styles/open-workbench/topbar-tabs.css')
  const narrow = css.slice(css.indexOf('@media (max-width: 960px)'))
  const window = narrow.slice(0, narrow.indexOf("html[data-theme='dark']"))
  assert.match(window, /\.open-workbench-conversation \{[^}]*position: fixed/, '控制台固定定位，脱离栅格')
  assert.match(window, /top: calc\(50% \+ var\(--fm-titlebar-h, 40px\) \/ 2\); left: 50%;/, '在顶栏以下可用区水平垂直居中')
  assert.match(window, /transform: translate\(-50%, -50%\)/, '居中位移')
  assert.match(window, /height: min\(720px, calc\(100dvh - var\(--fm-titlebar-h, 40px\) - 32px\)\)/, '扣除顶栏高度避免遮挡')
  assert.match(window, /border-radius: 16px/, '与全站弹窗同一圆角')
  assert.match(window, /background: var\(--panel\)[^}]*border: 1px solid var\(--line\)/, '浮在画面之上必须自带底与边框')
  assert.match(window, /box-shadow: var\(--fm-shadow-float/, '悬浮窗带投影')
  assert.doesNotMatch(window, /hm-drawer-w|right: 0|height: 100/, '窄窗不再按抽屉贴边')
  assert.match(narrow, /html\[data-theme='dark'\][^{]*\.open-workbench-conversation \{[^}]*box-shadow/, '暗色主题投影同步')
  assert.match(narrow, /html\[data-theme='tactile'\][^{]*\.open-workbench-conversation \{[^}]*box-shadow/, '触感主题投影同步')
  assert.match(narrow, /\[data-editor='true'\] \.open-workbench-conversation \{[^}]*position: relative;[^}]*transform: none/, '编辑态控制台不做悬浮窗')

  const columns = src('features/workbench/styles/open-workbench/columns.css')
  const middle = columns.slice(columns.indexOf('@media (min-width: 961px) and (max-width: 1023px)'), columns.indexOf('@media (max-width: 960px)'))
  assert.match(middle, /grid-template-columns: minmax\(0, 1fr\) 0px var\(--hm-drawer-w\)/, '961–1023px 停靠列仍与左侧抽屉同宽')
  const docked = middle.slice(middle.indexOf('> .open-workbench-conversation {'))
  assert.doesNotMatch(docked, /border-left|box-shadow/, '停靠面板不描左边线、不投影，外观与宽屏一致')
})

/* ------------------------------------------------------------------ */
/* 2. 引用按 (projectId, sessionId) 隔离：三库资源与上传同一套规则       */
/* ------------------------------------------------------------------ */

test('三库资源桶：不同会话互不可见，未动过的桶显示工作流默认资源', () => {
  reviewCtx.seedScopedLibraryReferences([libraryRef('seed')])
  reviewCtx.addScopedLibraryReferences('p1', 'sA', [libraryRef('a1')])
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p1', 'sA').map((ref) => ref.id), ['asset:seed', 'asset:a1'], '首次写入把可见的默认资源一并收进本会话桶')
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p1', 'sB').map((ref) => ref.id), ['asset:seed'], '会话 B 看不到 A 加的素材')
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p2', 'sA').map((ref) => ref.id), ['asset:seed'], '不同项目同会话 ID 也严格隔离')
  reviewCtx.addScopedLibraryReferences('p1', 'sB', [uploadRef('u1'), libraryRef('a1')])
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p1', 'sB').map((ref) => ref.id), ['asset:seed', 'asset:a1'], '上传引用不进三库桶，同 id 不重复')
})

test('三库资源桶：发送成功只撤下已发出的引用，失败原样放回', () => {
  reviewCtx.addScopedLibraryReferences('p1', 'sA', [libraryRef('a1'), libraryRef('a2')])
  reviewCtx.consumeSessionLibraryReferences('p1', 'sA', ['asset:a1'])
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p1', 'sA').map((ref) => ref.id), ['asset:a2'])
  reviewCtx.restoreSessionLibraryReferences('p1', 'sA', [libraryRef('a1')])
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p1', 'sA').map((ref) => ref.id), ['asset:a2', 'asset:a1'], '失败后已发出的引用回到引用条')
  reviewCtx.consumeSessionLibraryReferences('p1', 'sB', ['asset:a2'])
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p1', 'sA').map((ref) => ref.id), ['asset:a2', 'asset:a1'], '消费别的会话不影响本会话')
})

test('提交前二次校验：属于其他会话的三库资源与上传都会被滤掉，未绑定的保留', () => {
  const ownLib = reviewCtx.addScopedLibraryReferences('p1', 'sA', [libraryRef('own')])[0]
  const otherLib = reviewCtx.addScopedLibraryReferences('p1', 'sB', [libraryRef('other')])[0]
  const ownUpload = reviewCtx.addScopedUploadReferences('p1', 'sA', [uploadRef('own')])[0]
  const otherUpload = reviewCtx.addScopedUploadReferences('p1', 'sB', [uploadRef('other')])[0]
  const pending = reviewCtx.addScopedLibraryReferences('p1', null, [libraryRef('pending')])[0]
  const kept = reviewCtx.filterReferencesForSession([ownLib, otherLib, ownUpload, otherUpload, pending, libraryRef('fresh')], 'p1', 'sA')
  assert.deepEqual(kept.map((ref) => ref.id), ['asset:own', 'upload:own', 'asset:pending', 'asset:fresh'])
})

test('旧草稿的参考片没有真实片段 id：能被识别，不再随请求发出', () => {
  const { isSyntheticReferenceSegment, draftAttachmentToReference } = draftRefs
  assert.equal(isSyntheticReferenceSegment('ref:vid-old:2-6'), true)
  assert.equal(isSyntheticReferenceSegment('ref:vid-old:1.5-2.25'), true)
  assert.equal(isSyntheticReferenceSegment('seg_real:1'), false)
  assert.equal(isSyntheticReferenceSegment('reference:asset_1'), false)
  assert.equal(isSyntheticReferenceSegment(undefined), false)

  const legacy = draftAttachmentToReference({ name: '参考片', size: 0, kind: 'video', source: 'ref', refVideoId: 'vid-old', refStart: 2, refEnd: 6 })
  assert.equal(isSyntheticReferenceSegment(legacy.segmentId), true, '无 assetId 的参考片仍是合成位置，必须拦截')
  const real = draftAttachmentToReference({ name: '参考片', size: 0, kind: 'video', source: 'ref', assetId: 'seg_real', refVideoId: 'vid', refStart: 2, refEnd: 6 })
  assert.equal(isSyntheticReferenceSegment(real.segmentId), false)
})

test('参考片「不要借鉴」随引用带过去：草稿模型、投递条目与草稿读写都保留', () => {
  const base = { name: '参考片', size: 0, kind: 'video', source: 'ref', assetId: 'seg_1', refVideoId: 'vid', refStart: 1, refEnd: 3 }
  assert.equal(draftRefs.draftAttachmentToReference({ ...base, refAvoid: '不要快速剪辑' }).avoid, '不要快速剪辑')
  assert.equal('avoid' in draftRefs.draftAttachmentToReference(base), false, '没填就不带空字段')

  const pending = { assetId: 'pa', kind: 'ref', purpose: 'reference', note: '', ref: { title: '开场', videoId: 'v', start: 0, end: 2, brief: '节奏' } }
  assert.equal(pendingDelivery.toDeliverable({ ...pending, refAvoid: '手持晃动' }).refAvoid, '手持晃动')
  assert.equal(pendingDelivery.toDeliverable({ ...pending, ref: { ...pending.ref, avoid: '变焦' } }).refAvoid, '变焦', '条目卡只有引用自带 avoid 时也读得到')
  assert.equal('refAvoid' in pendingDelivery.toDeliverable(pending), false)

  const key = draftStore.draftKey('p1', 'sA')
  const attachment = { ...base, refAvoid: '不要字幕' }
  draftPersistence.persistDraft(key, { text: '', attachments: [attachment], targetSnapshot: null })
  const restored = draftPersistence.loadPersistedDraft(key)
  assert.equal(restored.attachments[0].refAvoid, '不要字幕', '刷新后「不要借鉴」仍在')
  assert.equal(draftRefs.draftAttachmentToReference(restored.attachments[0]).avoid, '不要字幕')
})

test('修改提交：合成位置的参考片被拦下，真实片段与上传照常发出', async () => {
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  const args = {
    buildRequest: (prompt, kind, constraints) => ({
      kind, prompt, scope: 'project', sceneIds: [], constraints,
      references: [
        { id: 'ref:vid-old:2-6', role: 'context', kind: 'reference', segmentId: 'ref:vid-old:2-6', videoId: 'vid-old', label: '旧参考片' },
        { id: 'reference:seg_1', role: 'context', kind: 'reference', segmentId: 'seg_1', videoId: 'vid', label: '真实片段' },
        ...reviewCtx.addScopedUploadReferences('p1', 'sA', [uploadRef('file-a')]),
      ],
    }),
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
    threads: { sendMessage: spy(async () => ({ id: 'u-1' })), appendExtraMessage: spy() },
    updatePendingSubmission: spy(),
    viewedPreview: null,
  }
  assert.equal(await realModify.useRealModify(args).submitRealModify('参考开场节奏改一下'), true)
  const sent = studio.called('http.post')[0][2].references ?? []
  assert.equal(sent.some((ref) => ref.segmentId === 'ref:vid-old:2-6' || ref.id === 'ref:vid-old:2-6'), false, '合成位置不发给后端')
  assert.equal(sent.some((ref) => ref.segmentId === 'seg_1'), true, '真实片段照常发出')
  assert.equal(sent.some((ref) => ref.id === 'upload:file-a'), true, '本会话上传照常发出')
})

/* ------------------------------------------------------------------ */
/* 3. 草稿截图：写入图片库、刷新后回填、目标不再需要时清理              */
/* ------------------------------------------------------------------ */

test('单帧目标的大截图单独保存，刷新后按目标身份回填；读取未完成时迁移会等它', async () => {
  const preview = bigImage('P')
  const key = draftStore.draftKey('p', 'preview')
  draftPersistence.persistDraft(key, {
    text: '看这一帧', attachments: [],
    targetSnapshot: { version: 3, scope: 'frame', label: '第 2 秒', previewImage: preview },
  })
  const saved = JSON.parse(localStorage.getItem(draftPersistence.STORAGE_PREFIX + key))
  assert.equal(saved.targetSnapshot.previewImage, undefined, '大截图不写进文字草稿')
  assert.ok(saved.imageToken)
  assert.deepEqual(rows.get(key).images, { __preview__: preview }, '截图单独占图片库里的一条记录')

  // 刷新后：读回尚未完成时草稿里还没有截图，但迁移能等到它
  const draft = draftStore.getSessionDraft('p', 'preview')
  assert.equal(draft.targetSnapshot.previewImage, undefined)
  assert.equal(draftImages.isRestoringDraftImages(key), true)
  let restored = false
  const pending = draftImages.whenDraftImagesRestored(key).then(() => { restored = true })
  await tick()
  assert.equal(restored, false, '图片库事务返回前不算恢复完成')
  await finishRead(key)
  await pending
  assert.equal(draftStore.getSessionDraft('p', 'preview').targetSnapshot.previewImage, preview, '截图回到草稿')
  assert.equal(draftStore.getSessionDraft('p', 'preview').text, '看这一帧', '回填不改文字')

  // 同一目标只改文字：不重复写盘
  const before = writes
  draftStore.setSessionDraft('p', 'preview', { text: '补一句' })
  assert.equal(writes, before)
})

test('目标不再需要外存截图时，图片库里的旧记录会被清掉', async () => {
  const key = draftStore.draftKey('p', 'stale')
  const snapshot = { version: 1, scope: 'frame', previewImage: bigImage('S'), noteImages: { a: bigImage('A') } }
  draftStore.setSessionDraft('p', 'stale', { text: '有图', targetSnapshot: snapshot })
  assert.ok(rows.has(key), '大图先写进图片库')
  draftStore.setSessionDraft('p', 'stale', {
    targetSnapshot: { ...snapshot, noteImages: { a: 'data:image/png;base64,small' }, previewImage: 'data:image/png;base64,small' },
  })
  await tick()
  await tick()
  assert.equal(rows.has(key), false, '图都内联保存后，图片库里的旧记录不再保留')
  assert.deepEqual(draftStore.getSessionDraft('p', 'stale').targetSnapshot.noteImages, { a: 'data:image/png;base64,small' })
})

/* ------------------------------------------------------------------ */
/* 4. 会话换键：整份草稿（含截图）与未发送引用一起迁到新会话            */
/* ------------------------------------------------------------------ */

test('首次发送建会话：草稿、截图、上传与三库引用从 __draft__ 迁到新会话并清空旧键', async () => {
  const preview = bigImage('M')
  draftStore.setSessionDraft('p1', null, {
    text: '把开头改短',
    intentAction: 'query',
    attachments: [{ name: 'a.png', size: 10, kind: 'image', fileId: 'f1', mimeType: 'image/png' }],
    targetSnapshot: { version: 2, scope: 'frame', previewImage: preview },
  })
  reviewCtx.addScopedUploadReferences('p1', null, [uploadRef('f1')])
  reviewCtx.addScopedLibraryReferences('p1', null, [libraryRef('m1')])
  assert.equal(reviewCtx.getScopedUploadReferences('p1', 'sNew').length, 0, '迁移前：未绑定会话的上传还不在新会话桶里')

  const moving = boundSession.moveSessionDraft('p1', null, 'sNew')
  await finishRead(draftStore.draftKey('p1', null))
  await moving

  const draft = draftStore.getSessionDraft('p1', 'sNew')
  assert.equal(draft.text, '把开头改短')
  assert.equal(draft.intentAction, 'query')
  assert.equal(draft.attachments.length, 1)
  assert.equal(draft.targetSnapshot.previewImage, preview, '截图随草稿一起迁过来')
  const old = draftStore.getSessionDraft('p1', null)
  assert.equal(old.text, '')
  assert.equal(old.targetSnapshot, null)
  assert.deepEqual(reviewCtx.getScopedUploadReferences('p1', 'sNew').map((ref) => ref.id), ['upload:f1'])
  assert.equal(reviewCtx.getScopedUploadReferences('p1', null).length, 0)
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p1', 'sNew').map((ref) => ref.id), ['asset:m1'])
  assert.deepEqual(reviewCtx.getScopedLibraryReferences('p1', null), [], '旧键的三库桶已清空')
  assert.equal(reviewCtx.filterReferencesForSession(reviewCtx.getScopedUploadReferences('p1', 'sNew'), 'p1', 'sNew').length, 1, '迁移后：上传归新会话，提交时不再被滤掉')
})

test('新建会话失败落到本地副本：首轮要求与只读意图保留在副本草稿里供重试', async () => {
  await boundSession.moveSessionDraft('p1', null, 'local-1', '首轮要求')
  const draft = draftStore.getSessionDraft('p1', 'local-1')
  assert.equal(draft.text, '首轮要求')
  assert.equal(draftStore.getSessionDraft('p1', null).text, '')
})

/* ------------------------------------------------------------------ */
/* 5. Bot 运行器：首条消息发出成功才开始一段对话，失败回收空会话        */
/* ------------------------------------------------------------------ */

function botFixture(id) {
  botStore.createBot(null, id)
  botStore.updateBot(id, {
    name: '测试 Bot', threads: {},
    inputs: [{ key: 'topic', label: '主题', kind: 'text', required: true }],
    instruction: '{{topic}}', skill: 'auto', outputMode: 'draft',
    engine: { harness: 'opencode', model: 'glm-5.4' }, projectId: 'p-1',
  })
  return botStore.getBotStoreSnapshot().bots.find((bot) => bot.id === id)
}

function installBotApi({ sendMessage }) {
  const calls = { createSession: [], deleteSession: [], sendMessage: [] }
  api.installStudioHttpApi({
    system: { capabilities: async () => ({ agent: { status: 'available' } }) },
    harnesses: {
      list: async () => ({
        items: [{ id: 'opencode', name: 'OpenCode', kind: 'acp', status: 'available', version: '2.6.4', note: null,
          capabilities: { streaming: 'token', cancel: 'graceful', resume: true, tools: true, reasoning: true, readOnlyPlan: false } }],
        cachedAt: '2026-12-26T10:00:00Z',
      }),
      models: async () => [{ id: 'glm-5.4', label: 'GLM 5.4', default: true }],
      options: async () => ({ items: [] }),
    },
    chat: {
      createSession: async (projectId) => { calls.createSession.push(projectId); return { id: 's-bot' } },
      sendMessage: async (sessionId, body) => { calls.sendMessage.push([sessionId, body]); return sendMessage() },
      deleteSession: async (sessionId) => { calls.deleteSession.push(sessionId) },
    },
  })
  return calls
}

test('Bot 首条消息发不出去：不记对话线、不通知会话创建，并删掉刚建的空会话', async () => {
  harnessesHook.resetHarnessProbeCache()
  const calls = installBotApi({ sendMessage: () => { throw new Error('服务不可用') } })
  await harnessesHook.refreshHarnesses(true)
  const bot = botFixture('bot-r4-fail')
  const onSessionCreated = spy()
  await assert.rejects(
    () => botRunner.sendToBot({ bot, projectId: 'p-1', mode: 'brief', values: { topic: '咖啡' }, onSessionCreated }),
    /指令没有发出去/,
  )
  assert.equal(onSessionCreated.calls.length, 0)
  assert.deepEqual(calls.deleteSession, ['s-bot'], '空会话已回收')
  assert.equal(botStore.getBotStoreSnapshot().bots.find((item) => item.id === 'bot-r4-fail').threads['p-1'], undefined, '不记入对话线')
})

test('Bot 首条消息发出成功：记下对话线并通知会话列表刷新，不删会话', async () => {
  harnessesHook.resetHarnessProbeCache()
  const calls = installBotApi({ sendMessage: () => ({ id: 'm-1' }) })
  await harnessesHook.refreshHarnesses(true)
  const bot = botFixture('bot-r4-ok')
  const onSessionCreated = spy()
  await botRunner.sendToBot({ bot, projectId: 'p-1', mode: 'brief', values: { topic: '咖啡' }, onSessionCreated })
  assert.equal(onSessionCreated.calls.length, 1)
  assert.equal(onSessionCreated.calls[0][0], 'p-1')
  assert.equal(botStore.getBotStoreSnapshot().bots.find((item) => item.id === 'bot-r4-ok').threads['p-1'], 's-bot')
  assert.deepEqual(calls.deleteSession, [])
})

/* ------------------------------------------------------------------ */
/* 6. 接线源码契约：RightPanel / App / ProjectBotMenu                   */
/* ------------------------------------------------------------------ */

test('RightPanel 源码契约：压缩状态按会话隔离、排队项带意图、只读模式不可用时提前拦下', () => {
  const rp = src('features/workbench/components/RightPanel.tsx')
  assert.match(rp, /const compacting = compactingKey === usageKey/, '「正在压缩」只属于发起压缩的那个会话')
  assert.match(rp, /setCompactingKey\(current => current === usageKey \? null : current\)/, '别的会话的压缩结束时不会误清本会话状态')
  assert.match(rp, /const applyQueuedMode = useCallback\(\(mode: 'ask' \| 'create'\)/, '排队项记住发送时的意图')
  assert.match(rp, /applyQueuedMode\(next\.mode\)/, '出队时先恢复意图再发送')
  assert.match(rp, /if \(discussing && !resolved\.readOnlyPlan\) \{[\s\S]{0,200}onNotice\?\.\(/, '只读模式不可用时在提问卡发送入口提前提示')
  assert.match(rp, /inFlightSendRef\.current = true[\s\S]*onSubmit\(v\)\)\.catch\(\(\) => false\)/, '发送异常按失败处理，走回填')
  assert.match(rp, /restoreSessionLibraryReferences\(projectId, doneSid, sentLibraryRefs\)/, '发送失败把三库引用放回引用条')
  assert.match(rp, /consumeSessionLibraryReferences\(projectId, doneSid, sentLibraryIds\)/, '发送成功撤下已发出的三库引用')
  assert.match(rp, /isSyntheticReferenceSegment\(ref\.segmentId\)/, '草稿同步引用时识别旧参考片的合成位置')
  assert.match(rp, /const sameDraftKey = syncedFromDraftRef\.current\.key === sessionDraft\.key/, '切换草稿键时隔离旧会话同步记录')
  assert.match(rp, /const removed = inFlightSendRef\.current \|\| !sameDraftKey \? \[\] : \[\.\.\.prevSynced\]/, '发送中或切会话不误删引用条')
  assert.match(rp, /if \(ref\.kind === 'upload'\) \{[\s\S]{0,160}sentUploadIds\.push\(ref\.id\)/, '+ 按钮上传的附件也纳入已发上传撤下清单')
})

test('draftImages 复核回归：清空目标后再选同一帧必须重写入库；读回期间改文字保留 imageToken', async () => {
  const key = draftStore.draftKey('p-reselect', 's1')
  const img = bigImage('R')
  const snapshot = {
    version: 1,
    scope: 'selection',
    label: '第 1 秒',
    previewImage: img,
    references: [{ id: 'preview:v1:1', role: 'target', kind: 'preview', label: '第 1 秒' }],
  }
  const first = draftImages.prepareDraftImages(key, snapshot)
  assert.ok(first.token)
  first.commit?.()
  await tick()
  assert.equal(writes, 1)
  assert.ok(rows.has(key), '首次写入后图片库存在记录')

  // 清空目标触发 scheduleClean，必须一并清掉内存 slots
  const cleaned = draftImages.prepareDraftImages(key, null)
  cleaned.commit?.()
  await tick()
  assert.equal(rows.has(key), false, '清空目标后图片库记录已删除')

  // 再次选回完全相同的帧，必须重新写入图片库而不是被旧内存槽位跳过
  const second = draftImages.prepareDraftImages(key, snapshot)
  assert.ok(second.token && second.commit, '重选同一帧应生成新的写盘提交')
  second.commit?.()
  await tick()
  assert.equal(writes, 2)
  assert.ok(rows.has(key), '重选同一帧后重新写回图片库')

  // 模拟刷新后异步读回进行中：用户编辑文字触发 prepareDraftImages，不得丢失 imageToken 或删除记录
  const restoringKey = draftStore.draftKey('p-restore-token', 's1')
  const storedToken = 'tok-restore-1'
  const restoreSnap = {
    version: 2,
    scope: 'selection',
    label: '第 2 秒',
    references: [{ id: 'preview:v2:2', role: 'target', kind: 'preview', label: '第 2 秒' }],
  }
  const pending = draftImages.restoreDraftImages(restoringKey, restoreSnap, storedToken, () => {})
  assert.equal(draftImages.isRestoringDraftImages(restoringKey), true)
  const duringRestore = draftImages.prepareDraftImages(restoringKey, restoreSnap)
  assert.equal(duringRestore.token, storedToken, '读回期间落盘必须保留既有 imageToken')
  assert.equal(duringRestore.commit, undefined, '读回期间不得触发清理')
  await finishRead(restoringKey)
  await pending
})

test('App 与 Bot 菜单源码契约：返回工作台的会话先校验，打开运行记录或离开工作台时清掉钉住态', () => {
  const app = src('app/App.tsx')
  assert.match(app, /const pinnedBotReturn = botReturnSession && botReturnSession\.projectId === openProject/, '钉住的会话必须属于当前项目')
  assert.match(app, /threads\.sessions\.some\(\(session\) => session\.id === botReturnSession\.sessionId && session\.projectId === openProject\)/, '会话已被删除时不再钉住')
  assert.match(app, /if \(view !== 'production' && botReturnSession\) setBotReturnSession\(null\)/, '离开工作台自动释放钉住会话')
  assert.match(app, /sessionPinned=\{pinnedBotReturn !== null\}/)
  assert.match(app, /onOpenRun=\{\(projectId, sessionId\) => \{[\s\S]{0,200}setBotReturnSession\(null\)/, '打开运行记录对应会话时清掉此前钉住的会话')
  const menu = src('features/bots/components/ProjectBotMenu.tsx')
  assert.match(menu, /\{run\?\.state === 'unknown' && \(/, '状态未知的运行始终提供「重新读取」')
})
