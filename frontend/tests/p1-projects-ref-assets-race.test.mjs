/**
 * Phase 1 · Batch P1-C 回归：项目创建 / 刷新竞态、参考片段草稿隔离、素材收藏增量合并。
 *
 * 对应缺陷编号：#10（片段编辑隔离）、#11（收藏 delta 合并）、#12（创建幂等）、#24（刷新 / 导航竞态）。
 * 全部用可控延迟（手动 resolve 的 Promise）模拟乱序响应，不依赖计时。
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, projectsMod, segMod, assetSvc, apiClient
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  projectsMod = await server.ssrLoadModule('/src/features/project/hooks/useProjects.ts')
  segMod = await server.ssrLoadModule('/src/features/reference/hooks/useSegmentEditing.ts')
  assetSvc = await server.ssrLoadModule('/src/features/assets/services/assetApiService.ts')
  apiClient = await server.ssrLoadModule('/src/api/index.ts')
})
after(async () => { await server?.close() })

test('默认项目名不带时间戳，跳过已有名称并复用空缺序号', () => {
  const { suggestProjectName } = projectsMod
  assert.equal(suggestProjectName([]), '新项目 1')
  assert.equal(suggestProjectName([{ name: '短片' }, { name: ' 新项目 1 ' }, { name: '新项目 3' }]), '新项目 2')
})

/** 手动控制的延迟响应。 */
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = () => new Promise((r) => setTimeout(r, 0))
const flush = async (n = 3) => { for (let i = 0; i < n; i += 1) await tick() }

/* ------------------------------------------------------------------ */
/* #12 创建幂等：同步锁 + 项目已建但会话失败时保留 projectId 供重试       */
/* ------------------------------------------------------------------ */

test('#12 CreationGate：同帧两次点击只放行一次', () => {
  const gate = new projectsMod.CreationGate()
  assert.equal(gate.tryAcquire(), true, '第一次点击拿到锁')
  assert.equal(gate.tryAcquire(), false, '第二次点击（同一帧）被拒')
  assert.equal(gate.held, true)
  gate.release()
  assert.equal(gate.tryAcquire(), true, '释放后可再次创建')
})

test('#12 runCreationFlow：项目建成、会话失败 → 记住 projectId；重试复用，不建第二个项目', async () => {
  const created = []
  let pending = null
  const setPending = (id) => { pending = id }
  const sessionFail = deferred()
  let sessionCalls = 0
  const args = {
    pendingProjectId: null,
    setPendingProjectId: setPending,
    createProject: async (onCreated) => { const p = { id: `p${created.length + 1}` }; created.push(p); onCreated(p.id); return p },
    createSession: async () => { sessionCalls += 1; if (sessionCalls === 1) return sessionFail.promise; return { session: { id: 's1' } } },
    isStale: () => false,
    navigate: () => {},
  }
  const first = projectsMod.runCreationFlow(args)
  await flush()
  assert.equal(created.length, 1)
  sessionFail.resolve({ session: null, error: '后端未就绪' })
  await assert.rejects(first, /后端未就绪/)
  assert.equal(pending, 'p1', '失败后 pending 记住已建项目')

  // 重试：传入 pending，不再 createProject
  let projectCalls = 0
  const retry = await projectsMod.runCreationFlow({
    ...args,
    pendingProjectId: pending,
    createProject: async () => { projectCalls += 1; return { id: 'p2' } },
  })
  assert.equal(projectCalls, 0, '重试复用已建项目，不再建项目')
  assert.equal(retry.result.projectId, 'p1')
  assert.equal(retry.result.sessionId, 's1')
  assert.equal(pending, null, '成功后清空 pending')
})

test('#12 runCreationFlow：会话抛异常（网络错误）同样保留 pending', async () => {
  let pending = 'sentinel'
  await assert.rejects(projectsMod.runCreationFlow({
    pendingProjectId: null,
    setPendingProjectId: (id) => { pending = id },
    createProject: async () => ({ id: 'px' }),
    createSession: async () => { throw new Error('network') },
    isStale: () => false,
    navigate: () => {},
  }), /network/)
  assert.equal(pending, 'px')
})

/* ------------------------------------------------------------------ */
/* #24 创建期间用户切走 → 只建不导航                                      */
/* ------------------------------------------------------------------ */

test('#24 runCreationFlow：创建期间用户已切视图 → 不劫持导航，但项目与会话照常建好', async () => {
  const navigated = []
  const { result, navigated: didNav } = await projectsMod.runCreationFlow({
    pendingProjectId: null,
    setPendingProjectId: () => {},
    createProject: async () => ({ id: 'nav-p' }),
    createSession: async (pid) => ({ session: { id: `s-${pid}` } }),
    isStale: () => true,
    navigate: (r) => navigated.push(r),
  })
  assert.equal(didNav, false)
  assert.equal(navigated.length, 0)
  assert.deepEqual(result, { projectId: 'nav-p', sessionId: 's-nav-p' })
})

/* ------------------------------------------------------------------ */
/* #24 刷新竞态：旧刷新晚到不能覆盖新结果、不能抹掉本地新建项目              */
/* ------------------------------------------------------------------ */

test('#24 mergeRefreshedProjects：服务端结果未包含的本地新建项目保留在末尾；已包含的不重复', () => {
  const local = { id: 'local1', name: '刚建的项目' }
  const server = [{ id: 'a' }, { id: 'local1' }, { id: 'b' }]
  assert.deepEqual(projectsMod.mergeRefreshedProjects(server, [local]).map((p) => p.id), ['a', 'local1', 'b'], '服务端已承认则不重复')
  assert.deepEqual(projectsMod.mergeRefreshedProjects([{ id: 'a' }], [local]).map((p) => p.id), ['a', 'local1'], '服务端未承认则保留')
  assert.deepEqual(projectsMod.mergeRefreshedProjects([{ id: 'a' }], []).map((p) => p.id), ['a'])
})

/** 给 ProjectListStore 注入可控延迟的列表请求；每次 list() 调用得到一个手动 resolve 的 deferred。 */
function installProjectsMock() {
  const calls = { list: [] }
  const project = (id) => ({
    id, name: id, tagline: '', stage: 'draft', durationMs: 0, counts: { storyboardSegments: 0, compositions: 0 },
    coverUrl: null, rootPath: `/p/${id}`, updatedAt: '2026-12-20T00:00:00Z', etag: '"e"',
  })
  const store = new projectsMod.ProjectListStore({
    list: () => { const d = deferred(); calls.list.push(d); return d.promise },
  })
  return { calls, project, store }
}

test('#24 ProjectListStore.refresh：慢的旧刷新晚到 → 不覆盖新结果', async () => {
  const { calls, project, store } = installProjectsMock()
  const r1 = store.refresh() // gen1 挂起
  const r2 = store.refresh() // gen2
  assert.equal(calls.list.length, 2)
  calls.list[1].resolve({ items: [project('fresh')], nextCursor: null })
  await r2
  assert.deepEqual(store.getState().list.map((p) => p.id), ['fresh'])
  assert.equal(store.getState().loading, false)
  // 旧的 gen1 现在才回来，带着过期的空列表
  calls.list[0].resolve({ items: [], nextCursor: null })
  await r1
  assert.deepEqual(store.getState().list.map((p) => p.id), ['fresh'], '过期响应不得覆盖新结果')
  assert.equal(store.getState().loading, false, '过期结算不得把 loading 翻回去')
})

test('#24 ProjectListStore：新建项目后，之前发起、尚未返回的刷新结算 → 刚建的项目仍在列表', async () => {
  const { calls, project, store } = installProjectsMock()
  const r1 = store.refresh() // 挂载刷新挂起
  store.rememberCreated(project('brand-new'))
  assert.deepEqual(store.getState().list.map((p) => p.id), ['brand-new'])
  // 挂载时的刷新现在返回，服务端快照里还没有 brand-new（读发生在创建之前）
  calls.list[0].resolve({ items: [project('old1')], nextCursor: null })
  await r1
  assert.deepEqual(store.getState().list.map((p) => p.id), ['old1', 'brand-new'], '刚建的项目不得被旧刷新抹掉')
  // 再刷新一次，服务端这次包含了 brand-new → 正常合并，不再重复
  const r2 = store.refresh()
  calls.list[1].resolve({ items: [project('brand-new'), project('old1')], nextCursor: null })
  await r2
  assert.deepEqual(store.getState().list.map((p) => p.id), ['brand-new', 'old1'])
})

test('#24 ProjectListStore：旧刷新以错误结算 → 不把新刷新的成功结果改成错误态', async () => {
  const { calls, project, store } = installProjectsMock()
  const r1 = store.refresh()
  const r2 = store.refresh()
  calls.list[1].resolve({ items: [project('ok')], nextCursor: null })
  await r2
  assert.equal(store.getState().error, null)
  calls.list[0].reject(new Error('旧请求超时'))
  await r1
  assert.equal(store.getState().error, null, '过期错误不得覆盖新结果')
  assert.deepEqual(store.getState().list.map((p) => p.id), ['ok'])
})

test('#24 ProjectListStore：归档/删除后本地保留记录一并清除，不会被旧刷新复活', async () => {
  const { calls, project, store } = installProjectsMock()
  const r1 = store.refresh()
  store.rememberCreated(project('doomed'))
  store.remove('doomed')
  assert.deepEqual(store.getState().list.map((p) => p.id), [])
  calls.list[0].resolve({ items: [project('other')], nextCursor: null })
  await r1
  assert.deepEqual(store.getState().list.map((p) => p.id), ['other'])
})

/* ------------------------------------------------------------------ */
/* #10 片段编辑隔离：(segmentId, field, editSeq)                          */
/* ------------------------------------------------------------------ */

const seg = (id, extra = {}) => ({
  id, videoId: 'v1', index: 0, start: 1, end: 5, status: 'ready', tags: [], observation: '', inference: '', suggestion: '',
  analysis: {}, extraAnalysis: {}, ...extra,
})

test('#10 保存成功：只对相同 (segmentId, field, editSeq) 回写并清脏', () => {
  const keys = [{ segmentId: 's1', field: 'observation', editSeq: 3 }]
  const r = segMod.draftsAfterSavedSegment({
    keys, currentId: 's1', drafts: { observation: '我改的', suggestion: '建议', start: '1.0', end: '5.0' },
    latestSeq: { observation: 3, suggestion: 0, startSec: 0, endSec: 0 }, saved: seg('s1', { observation: '服务端规范化后' }),
  })
  assert.equal(r.observation, '服务端规范化后', '同一 key：回写服务端值')
  assert.equal(r.suggestion, '建议', '其他字段不动')
  assert.equal(r.start, '1.0')
})

test('#10 请求飞行期间用户继续输入（editSeq 变了）→ 不用旧结果覆盖新输入', () => {
  const keys = [{ segmentId: 's1', field: 'observation', editSeq: 3 }]
  const r = segMod.draftsAfterSavedSegment({
    keys, currentId: 's1', drafts: { observation: '继续打的新内容', suggestion: '', start: '1.0', end: '5.0' },
    latestSeq: { observation: 4, suggestion: 0, startSec: 0, endSec: 0 }, saved: seg('s1', { observation: '第 3 次的内容' }),
  })
  assert.equal(r, null, '序号不匹配 → 不动输入框')
})

test('#10 保存期间用户切到别的片段 → 不动当前（另一片段的）输入框', () => {
  const keys = [{ segmentId: 's1', field: 'observation', editSeq: 1 }]
  const r = segMod.draftsAfterSavedSegment({
    keys, currentId: 's2', drafts: { observation: 's2 的观察', suggestion: '', start: '1.0', end: '5.0' },
    latestSeq: { observation: 1, suggestion: 0, startSec: 0, endSec: 0 }, saved: seg('s1', { observation: 'x' }),
  })
  assert.equal(r, null)
})

test('#10 另一个字段正在编辑 → 这次保存不清它的脏，也不改它的输入', () => {
  let dirty = new Set()
  dirty = segMod.addDirty(dirty, { segmentId: 's1', field: 'observation', editSeq: 1 })
  dirty = segMod.addDirty(dirty, { segmentId: 's1', field: 'suggestion', editSeq: 2 })
  // observation 保存成功，只清 observation 的这一条
  dirty = segMod.clearDirty(dirty, [{ segmentId: 's1', field: 'observation', editSeq: 1 }])
  assert.equal(segMod.isFieldDirty(dirty, 's1', 'observation', 1), false)
  assert.equal(segMod.isFieldDirty(dirty, 's1', 'suggestion', 2), true, 'suggestion 仍为脏')
  // 同字段但旧序号：不算脏（用户已再次编辑）
  assert.equal(segMod.isFieldDirty(dirty, 's1', 'observation', 0), false)
})

test('#10 并发删除：保存回写不复活已删片段；删除不吞掉其他片段刚保存的回写', () => {
  const list = [seg('s1'), seg('s2')]
  // 删除 s1 后，s1 的保存晚到
  const afterDelete = segMod.removeSegmentFromList(list, 's1')
  assert.deepEqual(afterDelete.map((s) => s.id), ['s2'])
  const merged = segMod.mergeUpdatedSegment(afterDelete, seg('s1', { observation: '迟到的回写' }))
  assert.deepEqual(merged.map((s) => s.id), ['s2'], '已删片段不复活')
  // s2 保存回写后，删除 s1：s2 的回写保留
  const savedS2 = segMod.mergeUpdatedSegment(list, seg('s2', { observation: '已保存' }))
  const afterDelete2 = segMod.removeSegmentFromList(savedS2, 's1')
  assert.equal(afterDelete2[0].observation, '已保存')
})

test('#10 mergeUpdatedSegment：目标存在才替换，其他片段原样', () => {
  const list = [seg('s1', { observation: 'a' }), seg('s2', { observation: 'b' })]
  const out = segMod.mergeUpdatedSegment(list, seg('s2', { observation: 'b2' }))
  assert.deepEqual(out.map((s) => s.observation), ['a', 'b2'])
})

/* ------------------------------------------------------------------ */
/* #11 收藏增量合并：基于新鲜服务端 tags 做 add / remove，不覆盖他窗新增标签  */
/* ------------------------------------------------------------------ */

test('#11 applyFavoriteDelta：只增删 ★，其余标签原样保留且不重复', () => {
  assert.deepEqual(assetSvc.applyFavoriteDelta(['夜景', '航拍'], true), ['夜景', '航拍', '★'])
  assert.deepEqual(assetSvc.applyFavoriteDelta(['夜景', '★', '航拍'], true), ['夜景', '航拍', '★'], '已收藏不重复加')
  assert.deepEqual(assetSvc.applyFavoriteDelta(['夜景', '★', '航拍'], false), ['夜景', '航拍'])
  assert.deepEqual(assetSvc.applyFavoriteDelta([], false), [])
})

/** 素材资源替身：记录 GET / PATCH 调用，返回可控。 */
function installAssetsMock(serverTags) {
  const calls = { get: 0, patches: [] }
  const etagOf = () => `"e${calls.get}"`
  const client = {
    assets: {
      get: async (id) => { calls.get += 1; return { id, name: 'a', tags: [...serverTags], etag: etagOf() } },
      update: async (id, body, etag) => { calls.patches.push({ id, body, etag }); return { id, name: 'a', tags: body.tags, etag: '"next"' } },
    },
  }
  apiClient.installStudioHttpApi(client)
  return calls
}

test('#11 toggleAssetFavorite：先 GET 新鲜 tags，只对 ★ 做 delta，并带新鲜 etag 提交', async () => {
  // 本地窗口看到的还是旧快照（无「新标签」），另一个窗口已经加了「新标签」
  const serverTags = ['夜景', '新标签-另一窗口加的']
  const calls = installAssetsMock(serverTags)
  await assetSvc.toggleAssetFavorite('a1', true)
  assert.equal(calls.get, 1, '提交前必须重新读取服务端记录')
  assert.equal(calls.patches.length, 1)
  assert.deepEqual(calls.patches[0].body.tags, ['夜景', '新标签-另一窗口加的', '★'], '另一窗口加的标签必须保留')
  assert.equal(calls.patches[0].etag, '"e1"', '带刚读到的 etag')
})

test('#11 toggleAssetFavorite：取消收藏只删 ★，不碰其他标签', async () => {
  const calls = installAssetsMock(['夜景', '★', '航拍'])
  await assetSvc.toggleAssetFavorite('a1', false)
  assert.deepEqual(calls.patches[0].body.tags, ['夜景', '航拍'])
})

test('#11 toggleAssetFavorite：不传 prefer 时按服务端当前值取反', async () => {
  const calls = installAssetsMock(['★'])
  await assetSvc.toggleAssetFavorite('a1')
  assert.deepEqual(calls.patches[0].body.tags, [], '服务端已收藏 → 取消')
  const calls2 = installAssetsMock(['x'])
  await assetSvc.toggleAssetFavorite('a1')
  assert.deepEqual(calls2.patches[0].body.tags, ['x', '★'], '服务端未收藏 → 加上')
})


test('项目列表出现空白错误文案仍显示失败，重试成功后清除提示', async () => {
  let fail = true
  const store = new projectsMod.ProjectListStore({ list: async () => {
    if (fail) throw new Error('   ')
    return { items: [] }
  } })
  await store.refresh()
  assert.equal(store.getState().loading, false)
  assert.ok(store.getState().error?.trim())
  fail = false
  await store.refresh()
  assert.equal(store.getState().error, null)
})

test('项目刷新过期后不再继续读取后续分页', async () => {
  const first = deferred()
  const calls = []
  const store = new projectsMod.ProjectListStore({ list: async cursor => {
    calls.push(cursor)
    return calls.length === 1 ? first.promise : { items: [] }
  } })
  const stale = store.refresh()
  await store.refresh()
  first.resolve({ items: [], nextCursor: 'obsolete' })
  await stale
  assert.deepEqual(calls, [undefined, undefined])
})
