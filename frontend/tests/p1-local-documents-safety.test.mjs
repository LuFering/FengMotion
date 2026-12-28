import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))

function createMemoryStorage() {
  const map = new Map()
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      const str = String(v)
      map.set(k, str)
      Object.defineProperty(storage, k, {
        value: str,
        configurable: true,
        enumerable: true,
        writable: true,
      })
    },
    removeItem: (k) => {
      map.delete(k)
      delete storage[k]
    },
    clear: () => {
      for (const k of [...map.keys()]) {
        map.delete(k)
        delete storage[k]
      }
    },
    _map: map,
  }
  return storage
}

function makeValidScene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'scene-1',
    projectId: 'proj-1',
    name: '开场场景',
    engine: 'remotion',
    width: 1920,
    height: 1080,
    fps: 30,
    durationSeconds: 5,
    background: '#000000',
    layers: [
      {
        id: 'layer-1',
        kind: 'text',
        name: '标题',
        visible: true,
        locked: false,
        x: 100,
        y: 100,
        width: 400,
        height: 120,
        rotation: 0,
        transformOriginX: 50,
        transformOriginY: 50,
        opacity: 1,
        start: 0,
        end: 5,
        text: '初始文案',
        fontSize: 48,
        fontWeight: 600,
        color: '#ffffff',
        align: 'center',
        fill: 'transparent',
        radius: 0,
        fit: 'contain',
        trimStart: 0,
        volume: 1,
        motion: 'none',
        entrance: 0,
        exit: 0,
        travel: 0,
        zoom: 1,
      },
    ],
    patches: {},
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  }
}

async function createIsolatedHarness(sharedLocalStorage, windowSessionStorage) {
  globalThis.localStorage = sharedLocalStorage
  if (windowSessionStorage === null) {
    delete globalThis.sessionStorage
  } else {
    globalThis.sessionStorage = windowSessionStorage
  }
  const server = await createServer({
    root,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  const apiMod = await server.ssrLoadModule('/src/api/index.ts')
  const store = await server.ssrLoadModule('/src/shared/local-documents/localDocuments.ts')
  const documentStore = await server.ssrLoadModule('/src/features/scene-editor/services/documentStore.ts')
  return { server, api: apiMod.studioHttpApi(), ApiError: apiMod.ApiError, store, documentStore }
}

let defaultLocalStorage
let defaultSessionStorage

before(() => {
  defaultLocalStorage = createMemoryStorage()
  defaultSessionStorage = createMemoryStorage()
  globalThis.localStorage = defaultLocalStorage
  globalThis.sessionStorage = defaultSessionStorage
})

after(() => {
  delete globalThis.localStorage
  delete globalThis.sessionStorage
})

test('#01 Scene JSON identity & schema guard rejects invalid schemaVersion/id/projectId without modifying doc or sending deletion PUT', async () => {
  const local = createMemoryStorage()
  const session = createMemoryStorage()
  const harness = await createIsolatedHarness(local, session)

  try {
    const putCalls = []
    const remoteRows = []
    harness.api.http.get = async () => remoteRows
    harness.api.http.put = async (path, body) => {
      putCalls.push({ path, body })
      const [ns, id] = path.split('/').slice(-2)
      const row = {
        namespace: ns,
        id: decodeURIComponent(id),
        projectId: body.projectId,
        revision: body.expectedRevision + 1,
        data: body.data,
        deleted: body.deleted,
        updatedAt: new Date().toISOString(),
      }
      const idx = remoteRows.findIndex((r) => r.namespace === row.namespace && r.id === row.id)
      if (idx >= 0) remoteRows[idx] = row
      else remoteRows.push(row)
      return row
    }

    await harness.store.initializeDocuments()

    const baseDoc = makeValidScene()
    harness.documentStore.saveDocument(baseDoc)
    await harness.store.flushLocalDocuments()
    assert.equal(putCalls.length, 1)
    assert.equal(putCalls[0].body.deleted, false)

    // 1. Reject schemaVersion !== 1
    const badSchema = harness.documentStore.parseSceneJsonDraft(
      JSON.stringify({ ...baseDoc, schemaVersion: 2 }),
      baseDoc,
    )
    assert.equal(badSchema.ok, false)
    assert.match(badSchema.error, /schemaVersion/)
    assert.throws(
      () => harness.documentStore.saveDocument({ ...baseDoc, schemaVersion: 2 }),
      /schemaVersion/,
    )

    // 2. Reject id !== currentDoc.id
    const badId = harness.documentStore.parseSceneJsonDraft(
      JSON.stringify({ ...baseDoc, id: 'scene-hijack' }),
      baseDoc,
    )
    assert.equal(badId.ok, false)
    assert.match(badId.error, /scene-1/)
    assert.throws(
      () => harness.documentStore.saveDocument({ ...baseDoc, id: 'scene-hijack' }, baseDoc),
      /scene-1/,
    )

    // 3. Reject projectId !== currentDoc.projectId
    const badProject = harness.documentStore.parseSceneJsonDraft(
      JSON.stringify({ ...baseDoc, projectId: 'proj-other' }),
      baseDoc,
    )
    assert.equal(badProject.ok, false)
    assert.match(badProject.error, /proj-1/)
    assert.throws(
      () => harness.documentStore.saveDocument({ ...baseDoc, projectId: 'proj-other' }, baseDoc),
      /proj-1/,
    )

    // 4. Reject non-array layers and invalid JSON
    const badLayers = harness.documentStore.parseSceneJsonDraft(
      JSON.stringify({ ...baseDoc, layers: null }),
      baseDoc,
    )
    assert.equal(badLayers.ok, false)
    assert.match(badLayers.error, /layers/)
    const badSyntax = harness.documentStore.parseSceneJsonDraft('{broken', baseDoc)
    assert.equal(badSyntax.ok, false)
    assert.match(badSyntax.error, /JSON 解析失败/)

    // Flush and assert NO deletion PUT and original saved document is untouched
    await harness.store.flushLocalDocuments()
    assert.equal(putCalls.length, 1, 'rejected JSON/save must not emit any PUT or deletion PUT')
    assert.equal(putCalls.some((c) => c.body.deleted === true), false)
    const saved = harness.documentStore.readDocuments('proj-1')
    assert.equal(saved.length, 1)
    assert.equal(saved[0].layers[0].text, '初始文案')

    // 5. Valid edit to layers/properties still succeeds and auto-saves cleanly
    const edited = {
      ...baseDoc,
      name: '已更新场景',
      layers: [{ ...baseDoc.layers[0], text: '新标题文案', fontSize: 64 }],
    }
    const validRes = harness.documentStore.parseSceneJsonDraft(JSON.stringify(edited), baseDoc)
    assert.equal(validRes.ok, true)
    const versionBefore = harness.documentStore.readDocumentsVersion('proj-1')
    harness.documentStore.saveDocument(validRes.document, baseDoc)
    await harness.store.flushLocalDocuments()

    assert.equal(putCalls.length, 2)
    assert.equal(putCalls[1].body.deleted, false)
    assert.equal(putCalls[1].body.data.name, '已更新场景')
    assert.equal(harness.documentStore.readDocuments('proj-1')[0].layers[0].text, '新标题文案')
    assert.equal(harness.documentStore.readDocumentsVersion('proj-1'), versionBefore + 1)

    // 6. Verify SceneConsolePanel wires JSON apply through parseSceneJsonDraft without mutating on error
    const consoleCode = readFileSync(`${root}/src/features/scene-editor/components/SceneConsolePanel.tsx`, 'utf8')
    assert.match(consoleCode, /parseSceneJsonDraft\(jsonDraft,\s*currentDoc\)/)
    assert.match(consoleCode, /if\s*\(!result\.ok\)\s*\{\s*setJsonError\(result\.error\)\s*return\s*\}/)
  } finally {
    await harness.server.close()
  }
})

test('#02 409 version conflict never silently overwrites another window on reload, keeps conflicted copy recoverable, and allows normal saves + identical-content retries', async () => {
  const sharedLocal = createMemoryStorage()
  const sessionA = createMemoryStorage()
  const harnessA = await createIsolatedHarness(sharedLocal, sessionA)

  const serverDocs = new Map()
  const putLog = []
  const now = () => new Date().toISOString()

  function installServerHandlers(api, ApiError) {
    api.http.get = async () => [...serverDocs.values()]
    api.http.put = async (path, body) => {
      const [ns, rawId] = path.split('/').slice(-2)
      const id = decodeURIComponent(rawId)
      const k = `${ns}:${id}`
      putLog.push({ key: k, body: structuredClone(body) })
      const current = serverDocs.get(k)
      const currentRev = current?.revision ?? 0
      if (body.expectedRevision !== currentRev) {
        throw new ApiError({
          code: 'conflict',
          httpStatus: 409,
          message: `版本冲突：期望版本 ${body.expectedRevision}，服务端已为 ${currentRev}`,
        })
      }
      const next = {
        namespace: ns,
        id,
        projectId: body.projectId,
        revision: currentRev + 1,
        data: structuredClone(body.data),
        deleted: Boolean(body.deleted),
        updatedAt: now(),
      }
      serverDocs.set(k, next)
      return structuredClone(next)
    }
  }

  try {
    // Initial server doc at revision 1
    const v1 = { id: 'w1', name: '初始版本 v1', projectId: 'p1' }
    serverDocs.set('workflow:w1', {
      namespace: 'workflow',
      id: 'w1',
      projectId: 'p1',
      revision: 1,
      data: v1,
      deleted: false,
      updatedAt: now(),
    })

    installServerHandlers(harnessA.api, harnessA.ApiError)
    await harnessA.store.initializeDocuments()

    // Window B saves v2 -> server advances to revision 2 AND Window B writes shared localStorage document-sync at revision 2
    const vB = { id: 'w1', name: '窗口B最新内容 v2', projectId: 'p1' }
    serverDocs.set('workflow:w1', {
      namespace: 'workflow',
      id: 'w1',
      projectId: 'p1',
      revision: 2,
      data: vB,
      deleted: false,
      updatedAt: now(),
    })
    sharedLocal.setItem(
      'fengmotion:document-sync:workflow:w1',
      JSON.stringify({ revision: 2, data: vB, deleted: false }),
    )

    // Window A edits its stale v1 -> vA_stale and attempts to persist
    const vA = { id: 'w1', name: '窗口A冲突副本', projectId: 'p1' }
    sharedLocal.setItem('fm-workflows-v2', JSON.stringify([vA]))
    harnessA.store.persistLocalDocument('fm-workflows-v2', [vA])

    await assert.rejects(harnessA.store.flushLocalDocuments(), /版本冲突/)
    assert.match(harnessA.store.documentsStatus().error, /版本冲突/)
    assert.equal(harnessA.store.documentsStatus().conflicts, 1)
    assert.equal(putLog.length, 1)
    assert.equal(putLog[0].body.expectedRevision, 1)

    // Simulate FULL reload of Window A (new module instance, same shared localStorage + same Window A sessionStorage)
    const harnessAReloaded = await createIsolatedHarness(sharedLocal, sessionA)
    try {
      installServerHandlers(harnessAReloaded.api, harnessAReloaded.ApiError)
      await harnessAReloaded.store.initializeDocuments()

      // CRITICAL: reload must NOT send any PUT overwriting Window B's revision 2 with Window A's stale content!
      assert.equal(putLog.length, 1, 'reloading after 409 must NEVER upload stale Window A copy over Window B')
      assert.equal(serverDocs.get('workflow:w1').revision, 2)
      assert.equal(serverDocs.get('workflow:w1').data.name, '窗口B最新内容 v2')

      // Conflict state stays visible and Window A's conflicted copy stays recoverable
      assert.equal(harnessAReloaded.store.documentsStatus().conflicts, 1)
      const conflicts = harnessAReloaded.store.documentConflicts()
      assert.equal(conflicts.length, 1)
      assert.equal(conflicts[0].baseRevision, 1)
      assert.equal(conflicts[0].localData.name, '窗口A冲突副本')

      const latestBackupKey = sharedLocal.getItem('fengmotion:local-document-backup:latest')
      assert.ok(latestBackupKey)
      assert.match(sharedLocal.getItem(latestBackupKey), /窗口A冲突副本/)

      // Reloading a SECOND time before explicit resolution keeps conflict visible & recoverable
      await harnessAReloaded.store.initializeDocuments()
      assert.equal(harnessAReloaded.store.documentsStatus().conflicts, 1)
      assert.equal(harnessAReloaded.store.documentConflicts()[0].localData.name, '窗口A冲突副本')

      // Explicit acknowledgement resolves conflict banner
      harnessAReloaded.store.acknowledgeDocumentDifferences()
      assert.equal(harnessAReloaded.store.documentsStatus().conflicts, 0)
      assert.equal(harnessAReloaded.store.documentConflicts().length, 0)

      // Normal single-window sequential saves still succeed (rev 2 -> 3 -> 4)
      const v3 = { id: 'w1', name: '窗口A合并后 v3', projectId: 'p1' }
      const v4 = { id: 'w1', name: '窗口A合并后 v4', projectId: 'p1' }
      sharedLocal.setItem('fm-workflows-v2', JSON.stringify([v3]))
      harnessAReloaded.store.persistLocalDocument('fm-workflows-v2', [v3])
      await harnessAReloaded.store.flushLocalDocuments()
      assert.equal(serverDocs.get('workflow:w1').revision, 3)

      sharedLocal.setItem('fm-workflows-v2', JSON.stringify([v4]))
      harnessAReloaded.store.persistLocalDocument('fm-workflows-v2', [v4])
      await harnessAReloaded.store.flushLocalDocuments()
      assert.equal(serverDocs.get('workflow:w1').revision, 4)

      // Identical-content retry succeeds cleanly without extra conflicting PUT
      const putsBeforeRetry = putLog.length
      harnessAReloaded.store.persistLocalDocument('fm-workflows-v2', [v4])
      await harnessAReloaded.store.flushLocalDocuments()
      assert.equal(putLog.length, putsBeforeRetry)
      assert.equal(harnessAReloaded.store.documentsStatus().error, '')
    } finally {
      await harnessAReloaded.server.close()
    }

    // Also verify reload WITHOUT sessionStorage (localStorage-only environment) still refuses to overwrite after 409
    const localOnly = createMemoryStorage()
    const harnessNoSession = await createIsolatedHarness(localOnly, null)
    try {
      serverDocs.set('workflow:w2', {
        namespace: 'workflow',
        id: 'w2',
        projectId: 'p1',
        revision: 1,
        data: { id: 'w2', name: 'v1', projectId: 'p1' },
        deleted: false,
        updatedAt: now(),
      })
      installServerHandlers(harnessNoSession.api, harnessNoSession.ApiError)
      await harnessNoSession.store.initializeDocuments()

      // Window B bumps w2 to rev 2 and writes shared document-sync
      const w2B = { id: 'w2', name: 'w2-窗口B', projectId: 'p1' }
      serverDocs.set('workflow:w2', {
        namespace: 'workflow',
        id: 'w2',
        projectId: 'p1',
        revision: 2,
        data: w2B,
        deleted: false,
        updatedAt: now(),
      })
      localOnly.setItem(
        'fengmotion:document-sync:workflow:w2',
        JSON.stringify({ revision: 2, data: w2B, deleted: false }),
      )

      const w2A = { id: 'w2', name: 'w2-窗口A旧稿', projectId: 'p1' }
      localOnly.setItem('fm-workflows-v2', JSON.stringify([w2A]))
      harnessNoSession.store.persistLocalDocument('fm-workflows-v2', [w2A])
      await assert.rejects(harnessNoSession.store.flushLocalDocuments(), /版本冲突/)

      const putsBeforeNoSessionReload = putLog.length
      const harnessNoSessionReloaded = await createIsolatedHarness(localOnly, null)
      try {
        installServerHandlers(harnessNoSessionReloaded.api, harnessNoSessionReloaded.ApiError)
        await harnessNoSessionReloaded.store.initializeDocuments()
        assert.equal(putLog.length, putsBeforeNoSessionReload, 'localStorage-only reload after 409 must not upload stale copy')
        assert.equal(serverDocs.get('workflow:w2').data.name, 'w2-窗口B')
        assert.equal(harnessNoSessionReloaded.store.documentsStatus().conflicts, 1)
        assert.equal(harnessNoSessionReloaded.store.documentConflicts()[0].localData.name, 'w2-窗口A旧稿')
      } finally {
        await harnessNoSessionReloaded.server.close()
      }
    } finally {
      await harnessNoSession.server.close()
    }
  } finally {
    await harnessA.server.close()
  }
})

test('#04 Async initialization queues early writes while ready===false, flushes them without deleting remote docs, and boundary never remounts app on epoch change', async () => {
  const local = createMemoryStorage()
  const session = createMemoryStorage()
  const harness = await createIsolatedHarness(local, session)

  try {
    let resolveGet
    const remoteRows = [
      {
        namespace: 'workflow',
        id: 'remote-existing',
        projectId: 'p1',
        revision: 3,
        data: { id: 'remote-existing', name: '远端已有工作流', projectId: 'p1' },
        deleted: false,
        updatedAt: new Date().toISOString(),
      },
    ]
    const putCalls = []
    harness.api.http.get = () =>
      new Promise((resolve) => {
        resolveGet = () => resolve(remoteRows.map((r) => structuredClone(r)))
      })
    harness.api.http.put = async (path, body) => {
      const [ns, rawId] = path.split('/').slice(-2)
      const id = decodeURIComponent(rawId)
      putCalls.push({ namespace: ns, id, body: structuredClone(body) })
      const row = {
        namespace: ns,
        id,
        projectId: body.projectId,
        revision: body.expectedRevision + 1,
        data: structuredClone(body.data),
        deleted: Boolean(body.deleted),
        updatedAt: new Date().toISOString(),
      }
      const idx = remoteRows.findIndex((r) => r.namespace === ns && r.id === id)
      if (idx >= 0) remoteRows[idx] = row
      else remoteRows.push(row)
      return structuredClone(row)
    }

    let notifications = 0
    const unsubscribe = harness.store.subscribeDocuments(() => {
      notifications += 1
    })

    // Start async initialization (GET is still in flight -> ready === false)
    const initPromise = harness.store.initializeDocuments()
    assert.equal(harness.store.documentsStatus().ready, false)

    // Perform early writes while ready === false
    const earlyWorkflow = { id: 'early-wf', name: '首屏前新建工作流', projectId: 'p1' }
    const earlyScene = makeValidScene({ id: 'early-scene', projectId: 'p1', name: '首屏前新建场景' })
    harness.store.persistLocalDocument('fm-workflows-v2', [earlyWorkflow])
    harness.store.persistLocalDocument('fengmotion:scene-documents:v1:p1', [earlyScene])

    // Must be queued (pending === 2), NOT silently dropped
    assert.equal(harness.store.documentsStatus().ready, false)
    assert.equal(harness.store.documentsStatus().pending, 2)
    assert.equal(putCalls.length, 0)

    // Resolve GET /local-documents and wait for init + flush
    resolveGet()
    await initPromise
    await harness.store.flushLocalDocuments()
    unsubscribe()

    assert.equal(harness.store.documentsStatus().ready, true)
    assert.equal(harness.store.documentsStatus().pending, 0)
    assert.ok(notifications > 0, 'listeners must be notified when initialization completes')

    // Both early writes were flushed to server
    assert.ok(putCalls.some((c) => c.namespace === 'workflow' && c.id === 'early-wf' && c.body.deleted === false))
    assert.ok(putCalls.some((c) => c.namespace === 'editor-document' && c.id === 'early-scene' && c.body.deleted === false))

    // Existing remote workflow must NOT be deleted by early write replay
    assert.equal(
      putCalls.some((c) => c.id === 'remote-existing' && c.body.deleted === true),
      false,
      'early write drain must not delete remote-only records discovered during hydrate',
    )
    const storedWorkflows = JSON.parse(local.getItem('fm-workflows-v2') ?? '[]')
    assert.ok(storedWorkflows.some((w) => w.id === 'remote-existing'))
    assert.ok(storedWorkflows.some((w) => w.id === 'early-wf'))

    // Verify LocalDocumentsBoundary does NOT remount children via key={state.epoch}
    const boundaryCode = readFileSync(`${root}/src/shared/local-documents/LocalDocumentsBoundary.tsx`, 'utf8')
    assert.doesNotMatch(
      boundaryCode,
      /key=\{\s*state\.epoch\s*\}/,
      'LocalDocumentsBoundary must never remount the app tree via key={state.epoch}',
    )
    assert.doesNotMatch(boundaryCode, /<Fragment\s+key=/)
    assert.match(boundaryCode, /\{children\}/)
  } finally {
    await harness.server.close()
  }
})

test('#16 Per-document queue error tracking keeps failed doc error across unrelated successful PUTs and clears only when that same doc succeeds on retry', async () => {
  const local = createMemoryStorage()
  const session = createMemoryStorage()
  const harness = await createIsolatedHarness(local, session)

  try {
    const serverDocs = new Map()
    let failDocA = true

    harness.api.http.get = async () => [...serverDocs.values()]
    harness.api.http.put = async (path, body) => {
      const [ns, rawId] = path.split('/').slice(-2)
      const id = decodeURIComponent(rawId)
      if (ns === 'workflow' && id === 'doc-a' && failDocA) {
        throw new Error('doc-a 磁盘写入失败')
      }
      const k = `${ns}:${id}`
      const row = {
        namespace: ns,
        id,
        projectId: body.projectId,
        revision: (serverDocs.get(k)?.revision ?? 0) + 1,
        data: structuredClone(body.data),
        deleted: Boolean(body.deleted),
        updatedAt: new Date().toISOString(),
      }
      serverDocs.set(k, row)
      return structuredClone(row)
    }

    await harness.store.initializeDocuments()

    const docA = { id: 'doc-a', name: '失败文档 A', projectId: 'p1' }
    const docB = { id: 'doc-b', name: '成功文档 B', projectId: 'p1' }
    const sceneC = makeValidScene({ id: 'scene-c', projectId: 'p1' })

    // Batch with doc-a (fails) and doc-b (succeeds): doc-b saves, doc-a error is tracked
    harness.store.persistLocalDocument('fm-workflows-v2', [docA, docB])
    await assert.rejects(harness.store.flushLocalDocuments(), /doc-a 磁盘写入失败/)
    assert.ok(serverDocs.has('workflow:doc-b'), 'sibling doc-b must still be persisted')
    assert.equal(serverDocs.has('workflow:doc-a'), false)
    assert.equal(harness.store.documentErrors()['workflow:doc-a'], 'doc-a 磁盘写入失败')
    assert.match(harness.store.documentsStatus().error, /doc-a 磁盘写入失败/)

    // Unrelated successful PUT on another document key MUST NOT wipe doc-a's unresolved error!
    harness.store.persistLocalDocument('fengmotion:scene-documents:v1:p1', [sceneC])
    await assert.rejects(harness.store.flushLocalDocuments(), /doc-a 磁盘写入失败/)
    assert.ok(serverDocs.has('editor-document:scene-c'))
    assert.equal(harness.store.documentErrors()['workflow:doc-a'], 'doc-a 磁盘写入失败')
    assert.match(harness.store.documentsStatus().error, /doc-a 磁盘写入失败/)

    // Now doc-a succeeds on retry -> clears ONLY doc-a's error, and flushLocalDocuments() resolves cleanly
    failDocA = false
    harness.store.persistLocalDocument('fm-workflows-v2', [docA, docB])
    await harness.store.flushLocalDocuments()
    assert.ok(serverDocs.has('workflow:doc-a'))
    assert.equal(harness.store.documentsStatus().error, '')
    assert.deepEqual(harness.store.documentErrors(), {})
  } finally {
    await harness.server.close()
  }
})

test('initializeDocuments failure exposes initError without polluting write error, and clears on retry', async () => {
  const sharedLocal = createMemoryStorage()
  const harness = await createIsolatedHarness(sharedLocal, createMemoryStorage())
  try {
    let failInit = true
    harness.api.http.get = async () => {
      if (failInit) throw new Error('本地服务暂未启动')
      return []
    }

    await assert.rejects(harness.store.initializeDocuments(), /本地服务暂未启动/)
    assert.equal(harness.store.documentsStatus().ready, false)
    assert.equal(harness.store.documentsStatus().error, '')
    assert.match(harness.store.documentsStatus().initError, /本地服务暂未启动/)

    failInit = false
    await harness.store.initializeDocuments()
    assert.equal(harness.store.documentsStatus().ready, true)
    assert.equal(harness.store.documentsStatus().error, '')
    assert.equal(harness.store.documentsStatus().initError, '')
  } finally {
    await harness.server.close()
  }
})

test('按项目补读刚绑定的工作流，跨页定位并保留未同步的本地修改', async () => {
  const local = createMemoryStorage()
  const harness = await createIsolatedHarness(local, createMemoryStorage())
  try {
    harness.api.http.get = async () => []
    await harness.store.initializeDocuments()
    const rows = []
    const data = { projectId: 'p', id: 'target', name: '技能引用' }
    const record = { namespace: 'workflow', projectId: 'p', id: 'target', data, revision: 3, deleted: false }
    harness.api.http.get = async path => {
      rows.push(path)
      if (!path.includes('cursor=')) return { items: [{ ...record, projectId: 'foreign' }], nextCursor: 'next' }
      return { items: [record] }
    }
    const key = 'fm-workflows-v2'
    const pending = { id: 'mine', name: '未保存草稿' }
    local.setItem(key, JSON.stringify([pending]))
    assert.equal(await harness.store.loadMissingProjectWorkflow('p', 'target'), true)
    assert.deepEqual(rows, ['/local-documents/page?namespace=workflow&projectId=p', '/local-documents/page?namespace=workflow&projectId=p&cursor=next'])
    assert.deepEqual(JSON.parse(local.getItem(key)), [pending, data])
    const newer = { ...data, name: '本地重命名' }
    local.setItem(key, JSON.stringify([pending, newer]))
    assert.equal(await harness.store.loadMissingProjectWorkflow('p', 'target'), true)
    assert.deepEqual(JSON.parse(local.getItem(key)), [pending, newer])
  } finally { await harness.server.close() }
})
