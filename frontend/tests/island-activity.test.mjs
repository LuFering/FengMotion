import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let vite, model, client, render
before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  model = await vite.ssrLoadModule('/src/app/islandActivity.ts')
  client = await vite.ssrLoadModule('/src/features/creation/services/creationClient.ts')
  render = await vite.ssrLoadModule('/src/api/sourceRender.ts')
})
after(() => vite?.close())

const ids = { projectId: 'p', requestId: 'r', sessionId: 's', userMessageId: 'm' }
const job = { ...ids, createdAt: '2026-12-26T13:00:00Z', phase: 'editing', state: 'running' }
const activity = (override, mode) => model.creationActivity({ ...ids, mode, job: { ...job, ...override } })

test('排队不计时，渲染取阶段起点，未知阶段不外泄原文', () => {
  assert.equal(activity({ state: 'accepted' }).startedAt, null)
  const queue = activity({ queued: true, queueAhead: 2 })
  assert.equal(queue.startedAt, null)
  assert.match(queue.stage, /前方 2 项/)
  const start = '2026-12-26T13:10:12Z'
  assert.equal(activity({ phase: 'rendering', phaseStartedAt: start }).startedAt, Date.parse(start))
  assert.equal(activity({ phase: 'private text', startedAt: start }).startedAt, Date.parse(start))
  assert.doesNotMatch(JSON.stringify(activity({ phase: 'private text', result: { reply: 'private text' } })), /private/)
})

test('流光跟随当前显示的执行阶段，排队、停止和子任务回执保持静止', () => {
  const { isStageExecuting, renderActivity, localActivities, applyBotProgress } = model
  for (const state of ['accepted', 'queued', 'cancelling', 'cancelled', 'failed', 'awaiting_info', 'edited']) {
    assert.equal(isStageExecuting(activity({ state, result: {} })), false, state)
  }
  assert.equal(isStageExecuting(activity({ queued: true })), false)
  assert.equal(isStageExecuting(renderActivity({ ...ids, state: 'accepted' })), false)
  assert.equal(isStageExecuting(renderActivity({ ...ids, state: 'running' })), true)
  const parent = activity({ phase: 'working' })
  assert.equal(isStageExecuting(parent), true)
  for (const label of ['核对排队中', '核对字幕字数', '报告已就绪', '已取回报告', '核对失败']) {
    const [item] = applyBotProgress([parent], { ...ids, label })
    assert.equal(isStageExecuting(item), label === '核对字幕字数', label)
  }
  const tasks = ['queued', 'building', 'running'].map(status => ({ task: { id: status, status } }))
  const local = localActivities([{ role: 'ai', streaming: true }], tasks, 'p')
  assert.deepEqual(local.map(isStageExecuting), [false, true, true, true])
})

test('只读答复、需要选择、工作稿更新和返回成片分别判定', () => {
  const info = { state: 'awaiting_info', result: { reply: '已答复' } }
  assert.equal(activity(info, 'ask').status, 'done')
  assert.equal(activity(info, 'draft').status, 'waiting')
  const reply = '<question-form>{"id":"q1","title":"配色","questions":[{"id":"q","label":"风格","options":[{"id":"a","label":"清新"}]}]}</question-form>'
  assert.equal(activity({ ...info, result: { reply } }, 'ask').status, 'waiting')
  assert.equal(activity({ ...info, result: { reply: '选一个', sketches: [{}] } }, 'ask').status, 'waiting')
  assert.equal(activity({ state: 'edited', result: {} }).stage, '工作稿已更新')
  assert.equal(activity({ state: 'rendered', result: {} }).status, 'unknown')
  assert.equal(activity({ state: 'rendered', result: { artifactPath: 'movie.mp4' } }).stage, '已出片')
})

test('只追踪见过的运行，不复播历史，不重复计数，终态有优先级与保留期限', () => {
  const step = (items, next) => model.updateActivities(items, next, 10)
  const done = activity({ state: 'edited', result: {} })
  const failed = activity({ state: 'failed' })
  const waiting = activity({ state: 'awaiting_info', result: {} })
  for (const item of [done, failed, waiting]) assert.deepEqual(step([], item), [])
  const running = activity({})
  const first = step([], running)
  assert.equal(step(first, running), first)
  assert.equal(step(first, done)[0].expires, 5510)
  assert.deepEqual(step(first, activity({ state: 'cancelled' })), [])
  const unknown = step(first, model.creationActivity({ ...ids, job: null }))[0]
  assert.equal(unknown.messageId, ids.userMessageId)
  assert.equal(unknown.status, 'unknown')
  assert.equal(step([unknown], done)[0].status, 'done')
  const other = model.creationActivity({ ...ids, projectId: 'other', job: { ...job, projectId: 'other' } })
  const many = step(step(first, other), waiting)
  assert.deepEqual(many.map(a => a.status), ['waiting', 'running'])
  const retry = model.creationActivity({ ...ids, requestId: 'next', job: { ...job, requestId: 'next' } })
  assert.deepEqual(step(many, retry).map(a => a.status), ['running', 'running'])
})

test('关联消息和旧任务只显示一次，不转发提示词与内部工具', () => {
  const msg = { role: 'ai', streaming: true, taskId: 't', text: 'private', executedTools: [{ name: 'private' }] }
  const record = { projectId: 'p', task: { id: 't', status: 'running', mock: true, title: 'private' } }
  const local = model.localActivities([msg], [record], null)
  assert.equal(local.length, 1)
  assert.equal(local[0].mock, true)
  assert.doesNotMatch(JSON.stringify(local), /private/)
})

test('并行任务换阶段时保留阅读顺序，出现需补充的任务才提到前面', () => {
  const step = (items, next) => model.updateActivities(items, next, 0)
  const a = activity({ phase: 'working' })
  const b = model.creationActivity({ ...ids, projectId: 'p2', job: { ...job, projectId: 'p2' } })
  const list = step(step([], a), b)
  const changed = step(list, activity({ phase: 'rendering' }))
  assert.deepEqual(changed.map(item => item.id), list.map(item => item.id))
  assert.equal(changed.find(item => item.id === a.id).stage, '正在渲染视频')
  const waiting = step(changed, activity({ state: 'awaiting_info', result: {} }))
  assert.equal(waiting[0].id, a.id)
  assert.equal(waiting[0].status, 'waiting')
})

test('创作观察者只收到通过身份校验的作业，解除观察不影响请求', async () => {
  const seen = []
  const off = client.observeCreationJobs(update => seen.push(update.job?.state ?? null))
  const complete = { ...job, state: 'edited', result: { state: 'edited' } }
  await assert.rejects(client.pollCreationJob(ids, undefined, { ...complete, projectId: 'other' }), /身份不匹配/)
  await client.pollCreationJob(ids, undefined, complete)
  off()
  await client.pollCreationJob(ids, undefined, complete)
  assert.deepEqual(seen, [null, 'edited'])
})

test('手动出片沿用既有轮询，指纹过期、断线、停止都不能亮出片成功', async () => {
  globalThis.window = { setTimeout: cb => setTimeout(cb, 0) }
  try {
    for (const state of ['rendered', 'outdated', 'offline', 'failed', 'cancelled']) {
      const seen = []
      const off = render.observeRenderJobs(update => seen.push(update.state))
      let active, reads = 0
      const http = {
        post: async (_, body) => (active = { projectId: state, requestId: body.requestId, state: 'running' }),
        get: async path => {
          if (path.endsWith('/source/state')) return { projectId: state, version: 1, sourceHash: 'current' }
          reads++
          if (state === 'offline') throw new Error('offline')
          return { ...active, state: state === 'outdated' ? 'rendered' : state, result: { artifactPath: 'film.mp4', sourceHash: state === 'outdated' ? 'old' : 'current' } }
        },
      }
      const result = render.renderWorktree(http, state)
      if (state === 'rendered') await result
      else await assert.rejects(result)
      off()
      assert.equal(reads, 1)
      assert.deepEqual(seen, ['running', ['outdated', 'offline'].includes(state) ? 'unknown' : state])
    }
  } finally { delete globalThis.window }
})

test('手动出片等到运行才计时，断线后接回只读终态不冒充当前稿成功', async () => {
  globalThis.window = { setTimeout: cb => setTimeout(cb, 0) }
  const seen = []
  const off = render.observeRenderJobs(update => seen.push(model.renderActivity(update)))
  try {
    const projectId = 'reconnect'
    let requestId, reads = 0
    const http = {
      post: async (_, body) => {
        requestId = body.requestId
        return { projectId, requestId, state: 'accepted', updatedAt: job.createdAt }
      },
      get: async path => {
        if (path.endsWith('/source/state')) return { projectId, version: 1, sourceHash: 'current' }
        if (++reads === 1) return { projectId, requestId, state: 'running', updatedAt: job.createdAt }
        if (reads === 2) throw new Error('offline')
        return { projectId, requestId, state: 'rendered', result: { artifactPath: 'movie.mp4' } }
      },
    }
    await assert.rejects(render.renderWorktree(http, projectId))
    await render.settlePendingSourceRender(http, projectId)
    assert.equal(seen[0].startedAt, null)
    assert.equal(seen[1].startedAt, Date.parse(job.createdAt))
    assert.deepEqual(seen.map(a => a.stage), ['出片已受理', '正在渲染视频', '出片结果待确认', '出片记录已更新'])
    assert.equal(seen.reduce((items, item) => model.updateActivities(items, item, 0), [])[0].status, 'done')
  } finally { off(); delete globalThis.window }
})

test('实际派遣按任务身份和成员区分，后续无身份帧继承派遣，报告不进顶栏', async () => {
  const { delegationProgress } = await vite.ssrLoadModule('/src/features/chat/services/botProgress.ts')
  const call = (name, body) => ({ name, done: true, arguments: JSON.stringify(body) })
  const progress = delegationProgress([call('fm_bot_dispatch', { taskId: 't1', botId: 'visual', state: 'queued' }),
    call('fm_bot_status', { taskId: 't1', state: 'running', report: 'private' })])
  assert.equal(progress.botId, 'visual')
  assert.equal(progress.executing, true)
  assert.doesNotMatch(JSON.stringify(progress), /字幕|private/)
})

test('项目快照只唤醒活跃和待处理，独立交付可并存，忽略不在下一帧复活', async () => {
  const { reconcileTasks, emptyFeed, dismissItem } = await vite.ssrLoadModule('/src/app/islandFeed.ts')
  const task = (taskId, state) => ({ ...ids, taskId, state, botId: 'script', botName: '小羽', capability: 'script.outline.v1' })
  const snapshot = { projectId: 'p', items: [task('0','reviewed'), task('1','delivered'), task('2','running')] }
  let feed = reconcileTasks(emptyFeed, snapshot, [], 1)
  assert.deepEqual(feed.items.map(a => a.taskId), ['1','2'])
  feed = dismissItem(feed, feed.items[0].id, 2)
  feed = reconcileTasks(feed, snapshot, [], 3)
  assert.deepEqual(feed.items.map(a => a.taskId), ['2'])
  feed = reconcileTasks(feed, { ...snapshot, items: [task('1','applied'), task('2','failed')] }, [], 4)
  assert.equal(feed.items[0].status, 'failed')
  assert.equal(feed.items.some(a => a.taskId === '0'), false)
})

test('静默进度不抢主行，完成期限固定，历史只保留最近十条导航摘要', async () => {
  const { emptyFeed, receiveSignal, signalActivity, mainActivities, dismissItem } = await vite.ssrLoadModule('/src/app/islandFeed.ts')
  const signal = (id, status) => signalActivity({ id, status, source: 'media', projectId: 'p', stage: '素材导入',
    thumb: 'private', progress: 2, destination: 'assets' }, [])
  let feed = receiveSignal(emptyFeed, signal('upload', 'running'), 0)
  assert.equal(feed.items[0].progress, 1)
  assert.deepEqual(mainActivities(feed.items), [])
  feed = receiveSignal(feed, signal('upload', 'done'), 1)
  feed = receiveSignal(feed, signal('upload', 'done'), 800)
  assert.equal(feed.items[0].expires, 2501)
  for (let i = 0; i < 12; i++) {
    const next = signal(String(i), 'failed')
    feed = receiveSignal(feed, next, 1000 + i)
    assert.equal(mainActivities(feed.items)[0].id, next.id)
    feed = dismissItem(feed, next.id, 1000 + i)
  }
  assert.equal(feed.history.length, 10)
  assert.equal(feed.history[0].id, signal('11', 'failed').id)
  assert.equal(feed.history.at(-1).destination, 'assets')
  assert.doesNotMatch(JSON.stringify(feed.history), /private/)
})

test('委托去重限于同项目、会话和任务，另一项并行任务仍可操作', async () => {
  const { mainActivities } = await vite.ssrLoadModule('/src/app/islandFeed.ts')
  const parent = { ...activity({}), delegate: { taskId: 'a' } }
  const child = { ...ids, source: 'bot', status: 'running', taskId: 'a' }
  const another = { ...child, taskId: 'b' }
  const otherSession = { ...child, sessionId: 'other' }
  const delivered = { ...child, status: 'waiting' }
  assert.deepEqual(mainActivities([parent, child, another, otherSession, delivered]), [parent, another, otherSession, delivered])
})

test('搭档栏按项目与成员合并实况，主岛已收拢的委托仍可点名，初始历史和正文不进入角标', async () => {
  const { emptyFeed, reconcileTasks, mainActivities, partnerSignals } = await vite.ssrLoadModule('/src/app/islandFeed.ts')
  const { partnerActivity } = await vite.ssrLoadModule('/src/features/bots/model/partnerActivity.ts')
  const members = (await vite.ssrLoadModule('/src/features/bots/model/members.ts')).newPreviews()
  const task = (taskId, botId, state) => ({ ...ids, taskId, botId, state, summary: 'private', question: 'private', phase: 'private' })
  const snapshot = { projectId: 'p', roster: { detached: ['g'] }, items: [
    task('a', 'subtitle', 'running'), task('b', 'visual', 'delivered'), task('c', 'subtitle', 'awaiting_info'),
    task('d', 'polish', 'running'), task('e', 'review', 'queued'), task('f', 'architect', 'reviewed'),
    task('g', 'script', 'running'), { ...task('h', 'script', 'running'), projectId: 'other' },
  ] }
  const { items } = reconcileTasks(emptyFeed, snapshot, members, 1)
  const all = [...items, { ...activity({}), delegate: { taskId: 'd' } }]
  assert.ok(!mainActivities(all).some(i => i.taskId === 'd'))
  const signals = partnerSignals(all)
  assert.doesNotMatch(JSON.stringify(signals), /private/)
  const seen = partnerActivity(members, 'p', signals)
  assert.deepEqual(seen.map(i => [i.owner, i.mark]), [['subtitle', 'question'], ['visual', 'review'], ['polish', 'working'], ['review', 'queued']])
  assert.equal(seen[0].id, items.find(i => i.taskId === 'c').id)
  assert.deepEqual(partnerActivity(members, 'other', signals), [])
  assert.deepEqual(partnerActivity(members, undefined, signals), [])
})

test('审批沿项目、会话、请求找回本机成员，不改审批导航，不把全局操作归给子 Bot', async () => {
  const { withApprovals, partnerSignals } = await vite.ssrLoadModule('/src/app/islandFeed.ts')
  const { partnerActivity } = await vite.ssrLoadModule('/src/features/bots/model/partnerActivity.ts')
  const members = (await vite.ssrLoadModule('/src/features/bots/model/members.ts')).newPreviews()
  const primary = members.find(b => b.templateId === 'script')
  members.push({ ...primary, copyOfTemplate: true, id: 'copy' })
  const running = { ...activity({}), botId: 'copy' }
  const target = { ...ids, approvalId: 'approve' }
  const parallel = { ...running, sessionId: 'other' }
  const commission = { ...running, source: 'bot', registryId: 'subtitle', taskId: 'child' }
  const [approved, ...kept] = withApprovals([running, parallel, commission], [target])
  assert.deepEqual(kept, [parallel, commission])
  assert.equal(approved.botId, undefined)
  assert.equal(approved.approvalId, target.approvalId)
  const signals = partnerSignals([approved, running])
  const active = { id: 'local', phase: 'approval', step: '等待审批', projectId: 'p' }
  assert.equal(partnerActivity(members, 'p', [], active).length, 0)
  const seen = partnerActivity(members, 'p', signals, { ...active, domain: 'studio', registryId: 'script' })
  assert.deepEqual(seen.map(i => [i.owner, i.local, i.mark]), [['script', true, 'approval'], ['member-copy', false, 'approval']])
  assert.deepEqual(partnerActivity(members, 'p', [], { ...active, domain: 'studio', memberId: 'gone' }), [])
  assert.equal(partnerActivity(members, 'p', [], { ...active, domain: 'assets' })[0].name, '素材整理')
  for (const key of ['projectId', 'sessionId', 'requestId']) {
    const [other] = withApprovals([running], [{ ...target, [key]: 'other' }])
    assert.deepEqual(partnerSignals([other]), [])
  }
  assert.deepEqual(partnerSignals([{ ...running, mock: true }, { ...running, status: 'cancelled' }]), [])
})

test('岛内用文件名与真实交付状态，保留原始对象给详情与审批', async () => {
  const { islandTrack, islandDelivery } = await vite.ssrLoadModule('/src/app/islandFeed.ts')
  const task = { track: 'public/captions/main.srt', state: 'delivered', sourceHash: 'draft' }
  assert.equal(islandTrack(task), 'main.srt')
  assert.equal(task.track, 'public/captions/main.srt')
  assert.equal(islandTrack({ track: '主画面' }), '主画面')
  assert.equal(islandDelivery(task), '待应用')
  assert.equal(islandDelivery({ ...task, advisory: true }), '已交付')
  assert.equal(islandDelivery({ ...task, sourceHash: '' }), '已交付')
  assert.equal(islandDelivery({ ...task, state: 'running' }), undefined)
})
