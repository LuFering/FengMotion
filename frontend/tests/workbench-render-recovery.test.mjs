import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server
let sourceRender
let projectClient
let worktree
let studioApi
const stored = new Map()

before(async () => {
  globalThis.sessionStorage = {
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: key => stored.delete(key),
  }
  globalThis.window = { setTimeout: callback => setTimeout(callback, 0) }
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  sourceRender = await server.ssrLoadModule('/src/api/sourceRender.ts')
  projectClient = await server.ssrLoadModule('/src/api/projectClient.ts')
  worktree = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useWorktreeState.ts')
  studioApi = await server.ssrLoadModule('/src/api/index.ts')
})

after(async () => {
  await server?.close()
  studioApi?.installStudioHttpApi(null)
  delete globalThis.window
  delete globalThis.sessionStorage
})

function installHttp(http) {
  studioApi.installStudioHttpApi({ http })
}

function savedRender(projectId, requestId) {
  stored.set('fm-source-render:' + projectId, JSON.stringify({ requestId, sourceHash: 'source-hash', baseVersion: 2, prompt: '' }))
}

const running = (projectId, requestId) => ({ projectId, requestId, state: 'running', result: null, errorCode: null, error: null })
const notFound = () => Object.assign(new Error('missing'), { httpStatus: 404, code: 'not_found' })

test('readSourceRecovery and recoverSource use the source/recovery contract', async () => {
  const calls = []
  const status = { sourceHash: 'files=1;sha256=abc', lock: null, recoveries: [] }
  installHttp({
    get: async path => { calls.push(['GET', path]); return status },
    post: async (path, body) => { calls.push(['POST', path, body]); return status },
  })

  assert.equal(await sourceRender.readSourceRecovery('project/a'), status)
  const body = { sourceHash: status.sourceHash, lockToken: 'lock-token', recoveryId: 'recovery-id' }
  assert.equal(await sourceRender.recoverSource('project/a', body), status)
  assert.deepEqual(calls, [
    ['GET', '/projects/project%2Fa/source/recovery'],
    ['POST', '/projects/project%2Fa/source/recovery', body],
  ])
})

test('renderFailureInfo normalizes HTTP raw codes and accepted-job terminal codes', () => {
  const cases = [
    ['source_changed', 'refresh_baseline', /工作稿已变化/],
    ['scene_version_conflict', 'refresh_baseline', /版本已变化/],
    ['project_busy', 'wait', /其他操作/],
    ['source_recovery_required', 'recover_source', /需先恢复工作稿/],
    ['source_busy', 'wait', /仍被占用/],
    ['recovery_manual_required', 'recover_source', /人工检查/],
    ['render_interrupted', 'refresh_baseline', /已中断/],
    ['render_unavailable', 'wait', /暂不可用/],
  ]
  for (const [code, action, message] of cases) {
    const fromHttp = sourceRender.renderFailureInfo({ code: 'conflict', details: { rawCode: code } })
    assert.equal(fromHttp.code, code)
    assert.equal(fromHttp.action, action)
    assert.match(fromHttp.message, message)
    const fromJob = sourceRender.renderFailureInfo({ state: 'failed', errorCode: code })
    assert.equal(fromJob.code, code)
    assert.equal(fromJob.action, action)
  }
  assert.equal(sourceRender.renderFailureInfo({ state: 'interrupted' }).code, 'render_interrupted')
  assert.equal(sourceRender.renderFailureInfo({ state: 'cancelled' }).code, 'render_cancelled')
})

test('an accepted job that disappears during polling clears its stale request id', async () => {
  const projectId = 'poll-404'
  const requestId = 'accepted-request'
  let jobReads = 0
  savedRender(projectId, requestId)
  const http = {
    get: async path => {
      if (path.endsWith('/render-jobs/' + requestId)) {
        jobReads++
        if (jobReads === 1) return running(projectId, requestId)
        throw notFound()
      }
      throw new Error('unexpected GET ' + path)
    },
    post: async () => assert.fail('resuming an accepted request must not POST'),
  }

  await assert.rejects(sourceRender.resumeWorktreeRender(http, projectId), error => error.code === 'render_job_missing')
  assert.equal(jobReads, 2)
  assert.equal(sourceRender.hasPendingSourceRender(projectId), false)
})

test('a confirmed render_unavailable rejection clears the request only after GET confirms 404', async () => {
  const projectId = 'render-unavailable'
  let readSource = 0
  let jobReads = 0
  const http = {
    get: async path => {
      if (path.endsWith('/source/state')) {
        readSource++
        return { projectId, version: 3, sourceHash: 'source-hash', renderedSourceHash: null, dirty: true, status: 'dirty', operationBusy: false, artifactPath: null }
      }
      jobReads++
      throw notFound()
    },
    post: async () => { throw Object.assign(new Error('server closing'), { httpStatus: 503, details: { rawCode: 'render_unavailable' } }) },
  }

  await assert.rejects(sourceRender.renderWorktree(http, projectId), error => error.details?.rawCode === 'render_unavailable')
  assert.equal(readSource, 1)
  assert.equal(jobReads, 1)
  assert.equal(sourceRender.hasPendingSourceRender(projectId), false)
})

test('settlePendingSourceRender quietly clears a missing job while cancel-before-submit keeps its request', async () => {
  const missingProject = 'settle-404'
  savedRender(missingProject, 'confirmed-missing')
  assert.deepEqual(await sourceRender.settlePendingSourceRender({ get: async () => { throw notFound() } }, missingProject), { status: 'missing' })
  assert.equal(sourceRender.hasPendingSourceRender(missingProject), false)

  const earlyProject = 'cancel-early-still-pending'
  savedRender(earlyProject, 'early-request')
  await assert.rejects(sourceRender.cancelWorktreeRender({ post: async () => { throw notFound() } }, earlyProject), error => error.code === 'render_cancel_not_ready')
  assert.equal(sourceRender.hasPendingSourceRender(earlyProject), true)
})

test('worktree failures retain a successful snapshot once, clear after threshold, and clear immediately on explicit 404', () => {
  assert.equal(worktree.WORKTREE_FAILURE_THRESHOLD, 2)
  const state = { projectId: 'worktree-project', version: 3, sourceHash: 'latest' }
  const transient = Object.assign(new Error('temporary disconnect'), { httpStatus: 503, code: 'network_error' })
  const first = worktree.worktreeFailureView(state, 0, transient)
  assert.equal(first.state, state)
  assert.equal(first.failed, false)
  assert.equal(first.failureCount, 1)
  const second = worktree.worktreeFailureView(first.state, first.failureCount, transient)
  assert.equal(second.state, null)
  assert.equal(second.failed, true)
  assert.equal(second.failureCount, 2)
  const missing = worktree.worktreeFailureView(state, 0, notFound())
  assert.equal(missing.state, null)
  assert.equal(missing.failed, true)
  assert.equal(missing.failureCount, 1)
})

test('posterUrl passes required version query and encodes projectId', () => {
  const calls = []
  installHttp({ url: (path, query) => { calls.push([path, query]); return 'api:' + path + ':' + query?.version } })
  assert.equal(projectClient.posterUrl('project/with space', 7), 'api:/projects/project%2Fwith%20space/poster:7')
  assert.deepEqual(calls, [
    ['/projects/project%2Fwith%20space/poster', { version: 7 }],
  ])
})
