import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, renderWorktree, resumeWorktreeRender, cancelWorktreeRender, hasPendingSourceRender, settlePendingSourceRender
const saved = new Map()
before(async () => {
  globalThis.sessionStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) }
  globalThis.window = { setTimeout: callback => setTimeout(callback, 0) }
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ renderWorktree, resumeWorktreeRender, cancelWorktreeRender, hasPendingSourceRender, settlePendingSourceRender } = await server.ssrLoadModule('/src/api/sourceRender.ts'))
})
after(async () => { await server?.close(); delete globalThis.window; delete globalThis.sessionStorage })

const source = projectId => ({ projectId, version: 2, sourceHash: 'working-hash' })
const complete = (projectId, requestId) => ({ projectId, requestId, state: 'rendered', result: { version: 3, artifactPath: 'renders/v3.mp4' } })

test('长片接回超过 1800 次查询仍跟踪原作业，并接收最后一次读取的成功结果', async () => {
  const projectId = 'long-film', requestId = 'render-long'
  saved.set('fm-source-render:long-film', JSON.stringify({ requestId, sourceHash: 'hash', baseVersion: 2, prompt: '' }))
  const timer = window.setTimeout
  let reads = 0
  try {
    window.setTimeout = callback => queueMicrotask(callback)
    const result = await resumeWorktreeRender({ get: async path => {
      assert.equal(path, '/projects/long-film/render-jobs/render-long')
      if (++reads > 1801) return complete(projectId, requestId)
      return { projectId, requestId, state: 'running', progressPercent: Math.floor(reads / 19) }
    } }, projectId)
    assert.equal(result.version, 3)
    assert.equal(reads, 1802)
    assert.equal(hasPendingSourceRender(projectId), false)
  } finally { window.setTimeout = timer }
})

test('接回只展示本项目已确认的渲染百分比，断线后清空样本并保留请求身份', async () => {
  const { sourceRenderProgress, subscribeRenderProgress, renderFailureInfo } = await server.ssrLoadModule('/src/api/sourceRender.ts')
  const projectId = 'progress', requestId = 'active'
  const samples = []
  const off = subscribeRenderProgress(() => samples.push([sourceRenderProgress(projectId), sourceRenderProgress('other')]))
  saved.set('fm-source-render:progress', JSON.stringify({ requestId, sourceHash: 'hash', baseVersion: 2, prompt: '' }))
  const values = [undefined, -1, 0, 63, 63, 100.1, 101]
  try {
    await assert.rejects(resumeWorktreeRender({ get: async () => {
      if (!values.length) throw new Error('offline')
      return { projectId, requestId, state: 'running', progressPercent: values.shift() }
    } }, projectId), /offline/)
    assert.deepEqual(samples, [[0, null], [63, null], [null, null]])
    assert.ok(hasPendingSourceRender(projectId))
    await resumeWorktreeRender({ get: async () => complete(projectId, requestId) }, projectId)
    assert.equal(hasPendingSourceRender(projectId), false)
    assert.match(renderFailureInfo({ code: 'render_timeout' }).message, /工作稿已保留.*重新出片/)
  } finally { off() }
})

test('render binds the server baseline and coalesces concurrent clicks', async () => {
  const projectId = 'render-once'
  let posted, calls = 0
  const http = {
    get: async () => source(projectId),
    post: async (_path, body) => { posted = body; calls++; return complete(projectId, body.requestId) },
  }
  const first = renderWorktree(http, projectId, 'confirmed output')
  const second = renderWorktree(http, projectId, 'confirmed output')
  assert.equal(first, second)
  assert.equal((await first).version, 3)
  assert.equal(calls, 1)
  assert.equal(posted.baseVersion, 2)
  assert.equal(posted.sourceHash, 'working-hash')
  assert.equal(saved.has(`fm-source-render:${projectId}`), false)
})

test('lost POST receipt queries the same job instead of creating a new request', async () => {
  const projectId = 'lost-receipt'
  let requestId, posts = 0, reads = 0
  const http = {
    get: async path => path.endsWith('/source/state') ? source(projectId) : (reads++, complete(projectId, requestId)),
    post: async (_path, body) => { posts++; requestId = body.requestId; throw new Error('lost connection') },
  }
  assert.equal((await renderWorktree(http, projectId)).version, 3)
  assert.equal(posts, 1)
  assert.equal(reads, 1)
})

test('polling failure retains request identity for reconnection', async () => {
  const projectId = 'resume-job'
  let original, reconnect = false, sourceReads = 0
  const http = {
    get: async path => {
      if (path.endsWith('/source/state')) { sourceReads++; return source(projectId) }
      throw new Error('temporarily offline')
    },
    post: async (_path, body) => {
      if (reconnect) { assert.equal(body.requestId, original); return complete(projectId, original) }
      original = body.requestId
      return { projectId, requestId: original, state: 'running' }
    },
  }
  await assert.rejects(renderWorktree(http, projectId), /temporarily offline/)
  assert.ok(saved.has(`fm-source-render:${projectId}`))
  assert.equal(hasPendingSourceRender(projectId), true)
  reconnect = true
  assert.equal((await renderWorktree(http, projectId)).version, 3)
  assert.equal(sourceReads, 1)
  assert.equal(hasPendingSourceRender(projectId), false)
})

test('baseline rejection clears the unaccepted request and requires a fresh baseline', async () => {
  const projectId = 'stale-render'
  const ids = []
  let sourceReads = 0
  const http = {
    get: async path => {
      if (path.endsWith('/source/state')) { sourceReads++; return source(projectId) }
      throw Object.assign(new Error('no such request'), { httpStatus: 404 })
    },
    post: async (_path, body) => { ids.push(body.requestId); throw Object.assign(new Error('source changed'), { httpStatus: 409 }) },
  }
  for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(renderWorktree(http, projectId), /source changed/)
  assert.notEqual(ids[0], ids[1])
  assert.equal(sourceReads, 2)
})


test('clean worktree cannot create a duplicate version', async () => {
  let posts=0
  const http={get:async()=>({...source('clean'),status:'clean',artifactPath:'renders/v3.mp4'}),post:async()=>{posts++;throw Error('must not post')}}
  await assert.rejects(renderWorktree(http,'clean'),e=>e.code==='source_already_rendered')
  assert.equal(posts,0)
})

test('mount settles completed saved request without resubmitting or confusing newer work', async () => {
  const projectId='settle-old',requestId='old-request'
  saved.set(`fm-source-render:${projectId}`,JSON.stringify({requestId,sourceHash:'old',baseVersion:2,prompt:''}))
  let posts=0
  await settlePendingSourceRender({get:async()=>complete(projectId,requestId),post:async()=>{posts++}},projectId)
  assert.equal(posts,0)
  assert.equal(hasPendingSourceRender(projectId),false)
  const http={get:async()=>({...source(projectId),sourceHash:'new-draft',status:'dirty'}),post:async(_p,body)=>{posts++;assert.equal(body.sourceHash,'new-draft');return complete(projectId,body.requestId)}}
  await renderWorktree(http,projectId)
  assert.equal(posts,1)
})

test('reconnected result for old source is not returned as current draft completion', async () => {
  const projectId='stale-completed',requestId='old'
  saved.set(`fm-source-render:${projectId}`,JSON.stringify({requestId,sourceHash:'old',baseVersion:2,prompt:''}))
  const http={get:async()=>({...source(projectId),sourceHash:'new'}),post:async()=>({...complete(projectId,requestId),result:{version:3,artifactPath:'renders/old.mp4',sourceHash:'old'}})}
  await assert.rejects(renderWorktree(http,projectId),e=>e.code==='source_render_outdated')
  assert.equal(hasPendingSourceRender(projectId),false)
})

test('cancel calls the remembered request cancel path and ends polling with render_cancelled', async () => {
  const projectId = 'cancel-running'
  let requestId, cancelPath
  let state = 'running'
  const job = () => ({
    projectId, requestId, state, result: null,
    errorCode: state === 'cancelled' ? 'render_cancelled' : null,
    error: state === 'cancelled' ? '出片已取消' : null,
  })
  const http = {
    get: async path => {
      if (path.endsWith('/source/state')) return source(projectId)
      return job()
    },
    post: async (path, body) => {
      if (path.endsWith('/cancel')) {
        cancelPath = path
        state = 'cancelled'
        return job()
      }
      requestId = body.requestId
      return job()
    },
  }
  const running = renderWorktree(http, projectId)
  running.catch(() => {})
  for (let i = 0; i < 20 && (!hasPendingSourceRender(projectId) || !requestId); i++) await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(hasPendingSourceRender(projectId), true)
  assert.ok(requestId)
  const cancelled = await cancelWorktreeRender(http, projectId)
  assert.equal(cancelPath, `/projects/${projectId}/render-jobs/${requestId}/cancel`)
  assert.equal(cancelled.state, 'cancelled')
  await assert.rejects(running, e => e.code === 'render_cancelled')
  assert.equal(hasPendingSourceRender(projectId), false)
})

test('cancel without an in-flight request sends no request', async () => {
  const projectId = 'nothing-pending'
  let calls = 0
  const http = {
    get: async () => { calls++; throw new Error('must not read') },
    post: async () => { calls++; throw new Error('must not post') },
  }
  const result = await cancelWorktreeRender(http, projectId)
  assert.equal(result, null)
  assert.equal(calls, 0)
})

test('cancel that arrives before the submit is accepted keeps the request identity', async () => {
  const projectId = 'cancel-too-early'
  let requestId
  let release
  const accepted = new Promise(resolve => { release = resolve })
  const http = {
    get: async path => {
      if (path.endsWith('/source/state')) return source(projectId)
      return { projectId, requestId, state: 'cancelled', result: null, errorCode: 'render_cancelled', error: '出片已取消' }
    },
    post: async (path, body) => {
      if (path.endsWith('/cancel')) throw Object.assign(new Error('no such request'), { httpStatus: 404 })
      requestId = body.requestId
      await accepted
      return { projectId, requestId, state: 'running', result: null }
    },
  }
  const running = renderWorktree(http, projectId)
  running.catch(() => {})
  for (let i = 0; i < 20 && !requestId; i++) await new Promise(resolve => setTimeout(resolve, 0))
  await assert.rejects(cancelWorktreeRender(http, projectId), e => e.code === 'render_cancel_not_ready')
  assert.equal(hasPendingSourceRender(projectId), true, '404 不能清掉尚在提交中的请求身份')
  release()
  await assert.rejects(running, e => e.code === 'render_cancelled')
  assert.equal(hasPendingSourceRender(projectId), false)
})

test('工作台刷新只 GET 原任务，同项目共用轮询，完成后清理身份', async () => {
  const projectId = 'resume', requestId = 'existing'
  saved.set(`fm-source-render:${projectId}`, JSON.stringify({ requestId, sourceHash: 'old', baseVersion: 2, prompt: '' }))
  const reads = []
  const http = {
    get: async path => {
      reads.push(path)
      return reads.length === 1 ? { projectId, requestId, state: 'running' } : complete(projectId, requestId)
    },
    post: () => assert.fail('不得重发出片请求'),
  }
  const pending = resumeWorktreeRender(http, projectId)
  assert.equal(pending, resumeWorktreeRender(http, projectId))
  assert.equal((await pending).version, 3)
  assert.deepEqual(reads, Array(2).fill('/projects/resume/render-jobs/existing'))
  assert.equal(hasPendingSourceRender(projectId), false)
  await assert.rejects(resumeWorktreeRender(http, projectId), /没有可接回/)
})

test('接回时断线或身份不符保留原请求，404 清理身份，不补发', async () => {
  const projectId = 'resume-lost', requestId = 'lost'
  saved.set(`fm-source-render:${projectId}`, JSON.stringify({ requestId, sourceHash: 'old', baseVersion: 2, prompt: '' }))
  const http = { get: async () => { throw new Error('offline') } }
  await assert.rejects(resumeWorktreeRender(http, projectId), /offline/)
  assert.equal(hasPendingSourceRender(projectId), true)
  http.get = async () => complete('other', requestId)
  await assert.rejects(resumeWorktreeRender(http, projectId), /身份不一致/)
  assert.equal(hasPendingSourceRender(projectId), true)
  http.get = async () => { throw Object.assign(new Error('missing'), { httpStatus: 404 }) }
  await assert.rejects(resumeWorktreeRender(http, projectId), /未找到原出片任务/)
  assert.equal(hasPendingSourceRender(projectId), false)
})

test('已出片但核对指纹时断线，保留身份供刷新后只读确认', async () => {
  const projectId = 'verify-again', requestId = 'verify-result'
  saved.set(`fm-source-render:${projectId}`, JSON.stringify({ requestId, sourceHash: 'working-hash', baseVersion: 2, prompt: '' }))
  const job = complete(projectId, requestId)
  job.result.sourceHash = 'working-hash'
  let online = false
  const http = { get: async path => {
    if (path.endsWith('/verify-result')) return job
    if (!online) throw new Error('offline')
    return source(projectId)
  } }
  await assert.rejects(resumeWorktreeRender(http, projectId), /offline/)
  assert.equal(hasPendingSourceRender(projectId), true)
  online = true
  assert.equal((await resumeWorktreeRender(http, projectId)).version, 3)
  assert.equal(hasPendingSourceRender(projectId), false)
})
