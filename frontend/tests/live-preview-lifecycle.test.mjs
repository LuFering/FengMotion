/**
 * 实时预览生命周期专项：连接状态机、进程租约释放、历史快照保活、排队续发走真实提交、技能选择迁移与兜底。
 *
 * 纯函数 / 可注入依赖的工厂直接行为测试；只能跑在 React 里的接线用源码断言（与仓库既有 Workbench.tsx 测试同一做法）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, beforeEach, test } from 'node:test'
import { fakeStudio, installBrowserGlobals, spy, startViteForModules, stateSpy } from './support/fake-studio.mjs'

installBrowserGlobals()

const read = (rel) => readFileSync(new URL(`../src/features/workbench/${rel}`, import.meta.url), 'utf8')

let server, api, live, skillChoice, filmCorrection, queueMod, submitMod, realModifyMod
before(async () => {
  server = await startViteForModules()
  api = await server.ssrLoadModule('/src/api/index.ts')
  live = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  skillChoice = await server.ssrLoadModule('/src/features/skills/model/skillChoice.ts')
  filmCorrection = await server.ssrLoadModule('/src/features/workbench/services/submitFilmCorrection.ts')
  queueMod = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useSubmitQueue.ts')
  submitMod = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useWorkbenchSubmit.ts')
  realModifyMod = await server.ssrLoadModule('/src/features/workbench/hooks/submit/useRealModify.ts')
})
after(async () => {
  api?.installStudioHttpApi(null)
  await server?.close()
})
beforeEach(() => {
  sessionStorage.clear()
  skillChoice.resetSkillState()
  api.installStudioHttpApi(null)
})

const tick = () => new Promise((r) => setTimeout(r, 0))

/* ------------------------------------------------------------------ */
/* useLivePreview：错误事件结束「源码已更新」遮罩与时间线锁        */
/* ------------------------------------------------------------------ */

test('build-error / runtime-error / no-composition 终态：同时清掉 reloading 与 layersPending', () => {
  const stuck = { reloading: true, layersPending: true }
  assert.deepEqual(live.clearRefreshOnTerminalError(stuck), { reloading: false, layersPending: false })
  // 只卡住遮罩（ready 已回、采集未回）或只锁着时间线，也都放开
  assert.deepEqual(live.clearRefreshOnTerminalError({ reloading: true, layersPending: false }), { reloading: false, layersPending: false })
  assert.deepEqual(live.clearRefreshOnTerminalError({ reloading: false, layersPending: true }), { reloading: false, layersPending: false })
  // 已经是干净的就不新建对象，避免多余渲染
  const clean = { reloading: false, layersPending: false }
  assert.equal(live.clearRefreshOnTerminalError(clean), clean)
})

test('useLivePreview：三个错误分支都接了终态清理，url 变化时在 effect 里作废旧写回与截帧', () => {
  const src = read('hooks/stage/useLivePreview.ts')
  for (const kind of ['build-error', 'runtime-error', 'no-composition']) {
    const start = src.indexOf(`case '${kind}'`)
    assert.notEqual(start, -1, `缺少 ${kind} 分支`)
    const branch = src.slice(start, src.indexOf('break', start))
    assert.match(branch, /setRefresh\(clearRefreshOnTerminalError\)/, `${kind} 必须同时结束遮罩与采集`)
    if (kind !== 'build-error') {
      assert.match(branch, /setMeta\(null\)/)
      assert.match(branch, /setPlaying\(false\)/)
      assert.match(branch, /setRuntimeError\(/)
    }
  }
  const buildErrorLine = src.split('\n').find((l) => l.includes("case 'build-error'"))
  assert.match(buildErrorLine, /if \(ev\.message\) setRefresh\(clearRefreshOnTerminalError\)/, 'build-error 携带 null（hello 握手）不得误清刷新态')
  // 不再在渲染期写 ref：committing 与挂起截帧都在 url 变化的 effect 里重置
  const effect = /useEffect\(\(\) => \{\s*committing\.current = null\s*settlePendingCaptures\(captures\.current[^]*?\}, \[url\]\)/
  assert.match(src, effect, 'url 变化时应重置 committing 并结算挂起的截帧')
  const renderReset = src.slice(src.indexOf('if (stateFor !== url) {'), src.indexOf('\n  }', src.indexOf('if (stateFor !== url) {')))
  assert.ok(renderReset.includes('setBuildError(null)'), '应定位到渲染期的重置块')
  assert.doesNotMatch(renderReset, /committing/, '渲染期不得写 committing ref')
})

/* ------------------------------------------------------------------ */
/* useLivePreview：停止时主动释放后端预览进程（租约 + 微任务延迟）      */
/* ------------------------------------------------------------------ */

test('预览进程租约：StrictMode 瞬时卸载重挂载不误杀，真正卸载才停进程', async () => {
  const tracker = live.createPreviewLeaseTracker()
  const deferred = []
  const stop = spy()
  tracker.markStarted('p1')
  tracker.acquire('p1')
  // StrictMode：卸载（排一次释放）后立刻重挂载
  live.schedulePreviewRelease({ key: 'p1', tracker, stop, defer: (fn) => deferred.push(fn) })
  tracker.acquire('p1')
  assert.equal(tracker.holdersOf('p1'), 2)
  for (const fn of deferred.splice(0)) fn()
  await tick()
  assert.equal(stop.calls.length, 0, '仍有持有者时不得停掉进程')
  assert.equal(tracker.holdersOf('p1'), 1, '只减一次计数')

  // 真正卸载
  live.schedulePreviewRelease({ key: 'p1', tracker, stop, defer: (fn) => deferred.push(fn) })
  assert.equal(stop.calls.length, 0, '延迟之前不立刻停')
  for (const fn of deferred.splice(0)) fn()
  await tick(); await tick()
  assert.deepEqual(stop.calls, [['p1']], '最后一个持有者释放后停掉进程')
  assert.equal(tracker.holdersOf('p1'), 0)
})

test('预览进程租约：没对后端启动过的连接不释放；切项目只停旧项目；在途启动完成后再停', async () => {
  const tracker = live.createPreviewLeaseTracker()
  const stop = spy()
  const now = { defer: (fn) => fn() }
  tracker.acquire('p2')
  live.schedulePreviewRelease({ key: 'p2', tracker, stop, ...now })
  await tick()
  assert.equal(stop.calls.length, 0, '从未启动（例如开发环境直连地址）就不调停接口')

  let finishStart
  const inFlightStart = new Promise((resolve) => { finishStart = resolve })
  tracker.markStarted('p1'); tracker.acquire('p1'); tracker.trackRequest('p1', inFlightStart)
  tracker.markStarted('p2'); tracker.acquire('p2')
  live.schedulePreviewRelease({ key: 'p1', tracker, stop, ...now })
  await tick()
  assert.equal(stop.calls.length, 0, '在途 start 尚未落定时不得抢先发 DELETE')
  finishStart()
  await tick(); await tick()
  assert.deepEqual(stop.calls, [['p1']], '在途 start 结束后只停掉切走的项目')
  assert.equal(tracker.holdersOf('p2'), 1, '新项目的连接不受影响')
})

test('useLivePreview：租约挂在 connKey 上，切换或卸载时调 stopLivePreview，重连与 devUrl 不调', () => {
  const src = read('hooks/stage/useLivePreview.ts')
  assert.match(src, /if \(conn && conn\.key !== connKey\) setConn\(null\)/, '离开实时后不能复用已经释放的地址')
  assert.match(src, /livePreviewLeases\.acquire\(connKey\)/)
  assert.match(src, /if \(!devUrl\) livePreviewLeases\.markStarted\(connKey\)/, '只有真正向后端启动过的连接才释放')
  const release = /useEffect\(\(\) => \{\s*if \(!connKey\) return\s*livePreviewLeases\.acquire\(connKey\)\s*return \(\) => \{[^]*?stopLivePreview\(key\)\.catch\(\(\) => \{\}\)[^]*?\}, \[connKey, devUrl\]\)/
  assert.match(src, release, '释放只跟随 connKey / devUrl，重连（attempt）不触发')
  assert.match(src, /if \(devUrl\) \{ livePreviewLeases\.forget\(connKey\); return \}/, '开发环境直连地址没有后端进程，不释放')
})

test('settlePendingCaptures：全部挂起的截帧按失败结算并清空', () => {
  const pending = new Map([['a', spy()], ['b', spy()]])
  assert.equal(live.settlePendingCaptures(pending, 7, '实时预览已重新连接'), 2)
  assert.equal(pending.size, 0)
  assert.deepEqual(pending, new Map())
  assert.equal(live.settlePendingCaptures(pending), 0)
})

/* ------------------------------------------------------------------ */
/* useLivePreview：轨道分组按组预计数（O(n)），结果与原规则一致      */
/* ------------------------------------------------------------------ */

test('liveTracks：同组大量重叠元素轨按序号命名，单条轨不加序号', () => {
  const n = 300
  // 同一时段出现的元素分到同类的不同轨：300 个都重叠 → 300 条「文字」轨
  const layers = Array.from({ length: n }, (_, i) => ({ key: `src/A.tsx:${i + 1}:1`, src: `src/A.tsx:${i + 1}:1`, name: `标题${i}`, kind: 'text', ranges: [[i, i + 600]] }))
  const tracks = live.liveTracks([], 30, layers)
  const text = tracks.filter((t) => t.category === 'text')
  assert.equal(text.length, n)
  assert.equal(text[0].name, '文字 1')
  assert.equal(text[n - 1].name, `文字 ${n}`)
  assert.equal(new Set(tracks.map((t) => t.id)).size, tracks.length, '轨道 id 不因分组而重复')

  const single = live.liveTracks([], 30, [layers[0]])
  assert.deepEqual(single.map((t) => t.name), ['文字'], '组内只有一条时不加序号')
  // 不重叠的片段放进同一条轨：同组两条不重叠的仍是同一条轨，不加序号
  const two = live.liveTracks([], 30, [
    { key: 'a', src: 'a', name: 'A', kind: 'text', ranges: [[0, 5]] },
    { key: 'b', src: 'b', name: 'B', kind: 'text', ranges: [[10, 15]] },
  ])
  assert.equal(two.length, 1)
  assert.equal(two[0].clips.length, 2)
  assert.equal(two[0].name, '文字')
  assert.match(read('hooks/stage/useLivePreview.ts'), /const groupSizes = new Map<string, number>\(\)/, '应先按组预计数，不在每条轨上 filter')
})

/* ------------------------------------------------------------------ */
/* 历史源码快照预览：启动失败也停进程；拿到地址后可见态保活            */
/* ------------------------------------------------------------------ */

function historicalTask(behavior = {}) {
  const start = spy(behavior.start ?? (async () => ({ url: 'http://127.0.0.1:5173/h' })))
  const stop = spy(async () => {})
  return { start, stop, task: { startHistoricalLivePreview: start, stopHistoricalLivePreview: stop } }
}

test('历史预览租约：共用一次启动，最后一个释放才停进程', async () => {
  const t = historicalTask()
  const leases = live.createHistoricalPreviewLeases(t.task)
  const a = leases.acquire('p1', 3)
  const b = leases.acquire('p1', 3)
  assert.equal(t.start.calls.length, 1, '同一项目同一版本共用一次启动')
  assert.equal(a.start, b.start)
  a.release(); a.release()
  await tick()
  assert.equal(t.stop.calls.length, 0, '仍有人在看时不许停')
  b.release()
  await tick(); await tick()
  assert.deepEqual(t.stop.calls, [['p1', 3]], '最后一个使用者离开后停掉进程')
  assert.equal(leases.leases.size, 0, '租约表清空')
})

test('历史预览租约：启动请求失败（超时）后同样停掉后端进程', async () => {
  const t = historicalTask({ start: async () => { throw new Error('timeout') } })
  const leases = live.createHistoricalPreviewLeases(t.task)
  leases.acquire('p1', 2).release()
  await tick(); await tick()
  assert.deepEqual(t.stop.calls, [['p1', 2]], '启动失败的分支也必须调用停止接口')
  assert.equal(leases.leases.size, 0)
})

test('历史预览租约：中途又有新使用者时不停进程', async () => {
  const t = historicalTask()
  const leases = live.createHistoricalPreviewLeases(t.task)
  const a = leases.acquire('p1', 1)
  const b = leases.acquire('p1', 1)
  a.release()
  leases.acquire('p1', 1)
  b.release()
  await tick()
  assert.equal(t.stop.calls.length, 0)
})

test('历史预览保活：可见时按 2 分钟续期，隐藏时不续期，切回前台立即续期，关闭后停止', () => {
  let hidden = false
  let fired = null, visible = null, cleared = 0, unwatched = 0
  const renew = spy()
  const stop = live.startKeepAlive(renew, {
    hidden: () => hidden,
    watch: (fn) => { visible = fn; return () => { unwatched += 1 } },
    setInterval: (fn, ms) => { fired = { fn, ms }; return 'timer-1' },
    clearInterval: (timer) => { assert.equal(timer, 'timer-1'); cleared += 1 },
  })
  assert.equal(fired.ms, 120_000, '与实时预览的保活间隔一致')
  fired.fn()
  assert.equal(renew.calls.length, 1, '页面可见时定时续期')
  hidden = true
  fired.fn()
  assert.equal(renew.calls.length, 1, '页面隐藏时不续期，让后端空闲回收生效')
  hidden = false
  visible()
  assert.equal(renew.calls.length, 2, '切回前台立即续期一次')
  stop()
  assert.equal(cleared, 1)
  assert.equal(unwatched, 1)
})

test('历史预览租约：启动失败后点击重试会摘除失败租约并重新发起启动', async () => {
  let calls = 0
  const t = historicalTask({
    start: async () => {
      calls += 1
      if (calls === 1) throw new Error('first attempt failed')
      return { url: 'http://127.0.0.1:5173/retry-ok' }
    },
  })
  const leases = live.createHistoricalPreviewLeases(t.task)
  const first = leases.acquire('p1', 5)
  await assert.rejects(first.start, /first attempt failed/)
  // 模拟 React 重试：同一同步周期内先 release 旧租约，再立刻 acquire
  first.release()
  const second = leases.acquire('p1', 5)
  assert.equal(await second.start, 'http://127.0.0.1:5173/retry-ok', '重试必须发起新的启动请求')
  assert.equal(t.start.calls.length, 2)
  assert.equal(t.stop.calls.length, 1, '旧失败租约已先清理')
  second.release()
  await tick(); await tick()
  assert.equal(t.stop.calls.length, 2)
})

test('历史预览租约：关闭时等待在途保活 renew 落定再发停，释放后再 renew 不发请求', async () => {
  let finishRenew
  let calls = 0
  const t = historicalTask({
    start: () => {
      calls += 1
      if (calls === 1) return Promise.resolve({ url: 'http://127.0.0.1:5173/h' })
      return new Promise((resolve) => { finishRenew = () => resolve({ url: 'http://127.0.0.1:5173/h' }) })
    },
  })
  const leases = live.createHistoricalPreviewLeases(t.task)
  const handle = leases.acquire('p1', 6)
  await handle.start
  const renewing = handle.renew()
  handle.release()
  await tick()
  assert.equal(t.stop.calls.length, 0, '在途保活未结束时不得提前发 DELETE')
  finishRenew()
  await renewing
  await tick(); await tick()
  assert.deepEqual(t.stop.calls, [['p1', 6]], '在途保活结束后立即停止进程')
  await handle.renew()
  assert.equal(t.start.calls.length, 2, '释放后再次调用 renew 不得发新请求')
})

test('HistoricalLivePreviewDialog：拿到地址后通过租约保活，关闭时停止并释放租约', () => {
  const src = read('components/HistoricalLivePreviewDialog.tsx')
  assert.match(src, /if \(url\) stopKeepAlive = startKeepAlive\(\(\) => lease\.renew\(\)\)/, '保活必须挂入同一租约')
  assert.match(src, /stopKeepAlive\?\.\(\)\s*lease\.release\(\)/, '关闭弹层时停止保活并释放')
})

/* ------------------------------------------------------------------ */
/* 排队续发走真实创作提交，并把后端创作任务运行态纳入暂停判定          */
/* ------------------------------------------------------------------ */

test('hasRunningCreation：accepted / running / queued / cancelling 算在跑，其余不算', () => {
  for (const state of ['accepted', 'running', 'queued', 'cancelling']) assert.equal(queueMod.hasRunningCreation([{ state }]), true, state)
  for (const state of ['failed', 'interrupted', 'cancelled', 'rendered', 'edited']) assert.equal(queueMod.hasRunningCreation([{ state }]), false, state)
  assert.equal(queueMod.hasRunningCreation([]), false)
})

test('useSubmitQueue / useWorkbenchSubmit / Workbench / RightPanel：排队改走真实提交并共享在途锁与失败回填', () => {
  const queue = read('hooks/submit/useSubmitQueue.ts')
  const submit = read('hooks/submit/useWorkbenchSubmit.ts')
  const wb = read('Workbench.tsx')
  const rp = read('components/RightPanel.tsx')
  assert.match(queue, /watchCreation\(projectId, null, onChange\)[\s\S]*useSyncExternalStore\([\s\S]*creationSnapshot\(projectId\)\.jobs/, '应订阅后端创作任务快照')
  assert.match(queue, /creationRunning \|\| busy \|\| \(!!task &&/, '真实创作任务与工程忙碌都算进行中')
  assert.match(submit, /const dispatchQueued = \(head: PendingSubmit\)/, '自动续发与手动启动共享同一把提交在途锁')
  assert.match(submit, /if \(!ok\) \{[\s\S]*setHoldQueue\(true\)/, '排队项提交失败或被拦截时回填队头并暂停队列')
  assert.match(rp, /drainingQueueRef\.current/, '右栏排队出队须等待 onSubmit 落定再发下一条')
  for (const [name, src] of [['useSubmitQueue', queue], ['useWorkbenchSubmit', submit]]) {
    assert.doesNotMatch(src, /tasks\.start\(/, `${name} 不得再调用 MockStudioApi 的 tasks.start`)
  }
  assert.match(submit, /startNow\?: \(/, 'startNow 仅保留为可选的兼容签名')
  assert.doesNotMatch(submit, /startNow\((head|item)\)/, 'startNow 不再被调用')
  assert.doesNotMatch(wb, /startNow/, 'Workbench 不再向提交链传 startNow')
  assert.match(wb, /submit: \(prompt\) => queuedSubmitRef\.current\(prompt\)/)
  assert.match(wb, /useEffect\(\(\) => \{ queuedSubmitRef\.current = submit \}, \[submit\]\)/)
  assert.match(wb, /busy: realModifyBusy \|\| realRenderBusy \|\| remoteCreationBusy \|\| sourceCreationBusy/)
  assert.match(submit, /const queueBusy = isLiveTask\(tasks\.active\?\.task\)[\s\S]*\}, \[tasks\.active\?\.task\.status, holdQueue, queueBusy, resumeTick\]\)/)
})

function wholeProjectArgs(over = {}) {
  const submitRealModify = spy(async () => true)
  return {
    submitRealModify,
    args: {
      adjustPendingConfirm: false,
      aiModifyTargetCapability: { allowed: true },
      boundSessionId: null,
      capturedPreview: { current: null },
      chat: { appendMessage: spy(), addUserMessage: spy(), setMessageTaskId: spy() },
      currentProjectRef: { id: 'project:p1', role: 'target', kind: 'project', projectId: 'p1', label: '整片' },
      currentSession: null,
      holdQueue: false,
      isLiveTask: () => false,
      pendingSubmits: [],
      projectId: 'p1',
      range: { active: false, span: null, reset: spy() },
      references: [],
      sessionDraft: { draft: { text: '调亮一点', attachments: [], targetSnapshot: null, intentAction: 'modify', updatedAt: Date.now() }, updateDraft: spy() },
      setConstraints: stateSpy({}),
      setHoldQueue: stateSpy(false),
      setLoopSpan: stateSpy(false),
      setNotice: stateSpy(''),
      setPendingSubmits: stateSpy([]),
      setPreviewLocation: stateSpy(null),
      setRealModifyError: stateSpy(''),
      setReferences: stateSpy([]),
      setScope: stateSpy('project'),
      spanModifyCapability: { allowed: true },
      submissionEngine: { model: 'm1', harness: 'h1' },
      submitRealModify,
      submitTimeSpan: spy(async () => true),
      targetEvaluation: { status: 'none' },
      tasks: { active: null, cancel: spy() },
      threads: null,
      startNow: spy(),
      ...over,
    },
  }
}

/* ------------------------------------------------------------------ */
/* 技能选择：空白项目从工作台项目级选择迁到会话，没会话时兜底读取      */
/* ------------------------------------------------------------------ */

test('resolveSubmitSkillChoice：会话没选过时把工作台项目级选择迁过去；会话已选过则不覆盖', () => {
  const projectKey = skillChoice.workbenchProjectSkillKey('p1')
  skillChoice.setSkillChoice(projectKey, 'skill-x')
  assert.equal(filmCorrection.resolveSubmitSkillChoice('p1', 'sNew'), 'skill-x', '新会话沿用工作台里选的技能')
  assert.equal(skillChoice.getSkillChoice('sNew'), 'skill-x')
  assert.equal(skillChoice.getSkillChoice(projectKey), 'inherit', '选择已迁到会话，项目级记录清掉')

  skillChoice.setSkillChoice(projectKey, 'skill-y')
  assert.equal(filmCorrection.resolveSubmitSkillChoice('p1', 'sNew'), 'skill-x', '会话里已有的显式选择优先')
  assert.equal(skillChoice.getSkillChoice(projectKey), 'skill-y', '没迁移就不动项目级记录')

  assert.equal(filmCorrection.resolveSubmitSkillChoice('p1', 'sOther'), 'skill-y')
})

test('resolveSubmitSkillChoice：没有会话时退回工作台项目级选择；都没有就是沿用', () => {
  assert.equal(filmCorrection.resolveSubmitSkillChoice('p1', null), 'inherit')
  skillChoice.setSkillChoice(skillChoice.workbenchProjectSkillKey('p1'), 'auto')
  assert.equal(filmCorrection.resolveSubmitSkillChoice('p1', null), 'auto')
  assert.equal(filmCorrection.resolveSubmitSkillChoice('p2', null), 'inherit', '别的项目的选择不串')
})

test('整片提交：工作台项目级选的技能随真实创作请求发出（经 submitFilmCorrection 与工作流绑定同步）', async () => {
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  skillChoice.setSkillChoice(skillChoice.workbenchProjectSkillKey('p1'), 'skill-x')
  const { args, submitRealModify } = wholeProjectArgs()
  assert.equal(await submitMod.executeWorkbenchSubmit(args, '把标题改成金色'), true)
  const bySkill = studio.called('http.post').find(([, url]) => String(url).endsWith('/by-skill'))
  assert.ok(bySkill, '技能选择应同步到项目工作流绑定')
  assert.deepEqual(bySkill[2], { skillId: 'skill-x' })
  assert.equal(submitRealModify.calls.length, 1, '整片修改仍交给真实修改链')
  assert.equal(args.startNow.calls.length, 0, '兼容保留的 startNow 不被调用')
})

test('整片提交：会话里显式选了「不用技能」时，工作台项目级选择不覆盖它', async () => {
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  skillChoice.setSkillChoice(skillChoice.workbenchProjectSkillKey('p1'), 'skill-x')
  const { args } = wholeProjectArgs({ boundSessionId: 'sOwn' })
  skillChoice.setSkillChoice('sOwn', 'none')
  assert.equal(await submitMod.executeWorkbenchSubmit(args, '把标题改成金色'), true)
  assert.equal(studio.called('http.post').filter(([, url]) => String(url).endsWith('/by-skill')).length, 0, '显式「不用技能」只解绑，不按项目级选择绑定技能')
  assert.equal(skillChoice.getSkillChoice('sOwn'), 'none')
})

test('submitFilmCorrection：请求前先把工作台项目级选择迁到会话，请求字段仍读会话', () => {
  const src = read('services/submitFilmCorrection.ts')
  assert.match(src, /migrateWorkbenchSkillChoice\(projectId, effectiveSid\)[\s\S]*skillRequestField\(getSkillChoice\(effectiveSid\)\)/, '先迁移，再按会话读取')
  assert.match(read('hooks/submit/useWorkbenchSubmit.ts'), /skillChoice: resolveSubmitSkillChoice\(projectId, effectiveSid\)/)
})

test('真实修改链：工作台项目级选的技能迁到会话，并随创作请求发出', async () => {
  const studio = fakeStudio()
  api.installStudioHttpApi(studio.client)
  skillChoice.setSkillChoice(skillChoice.workbenchProjectSkillKey('p1'), 'skill-x')
  const args = {
    buildRequest: (prompt, kind, constraints) => ({ kind, prompt, scope: 'project', sceneIds: [], references: [], constraints }),
    capturedPreview: { current: null },
    chat: { appendMessage: spy(), removeMessage: spy() },
    constraints: { preserveCamera: false, preserveCaptions: false, limitToSelection: false, reuseExistingComponents: false },
    correctionAttempt: { current: null },
    currentSceneState: null,
    ensureBoundSession: async () => ({ sessionId: 'sNew' }),
    filmProject: { ready: true },
    focusFeedback: spy(),
    pendingSubmissionRef: { current: null },
    previewDuration: 10,
    previewMediaRef: { current: null },
    projectId: 'p1',
    projectVersionLead: null,
    realModifyBusy: false,
    realRenderBusy: false,
    refreshCurrentScene: async () => {},
    remoteCreationBusy: false,
    rereadRuns: spy(),
    review: { addCorrection: spy(), brief: { original: '' }, keepNotes: '', record: spy() },
    sceneVersions: { refresh: async () => {} },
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
    tasks: { currentScene: async () => ({ scene: { initialized: true, version: 3 } }) },
    threads: null,
    updatePendingSubmission: spy(),
    viewedPreview: null,
  }
  assert.equal(await realModifyMod.useRealModify(args).submitRealModify('把标题改成金色'), true)
  assert.equal(skillChoice.getSkillChoice('sNew'), 'skill-x', '项目级选择已迁到本次提交的会话')
  assert.equal(skillChoice.getSkillChoice(skillChoice.workbenchProjectSkillKey('p1')), 'inherit')
  const posts = studio.called('http.post')
  const creation = posts.find(([, url]) => String(url).endsWith('/creation-jobs'))
  assert.equal(creation?.[2].skill, 'skill-x', '创作请求体带同一个技能')
})

/* ------------------------------------------------------------------ */
/* Workbench：一次性 URL 参数消费后从地址栏抹掉                  */
/* ------------------------------------------------------------------ */

test('Workbench：挂载后仅移除 panel / edit 两个一次性参数，保留其余 query 与 hash', () => {
  const wb = read('Workbench.tsx')
  assert.match(wb, /const ONE_SHOT_QUERY_KEYS = \['panel', 'edit'\]/)
  assert.match(wb, /useEffect\(\(\) => \{\s*const next = stripOneShotQuery\(window\.location\.href\)\s*if \(next !== null\) window\.history\.replaceState\(window\.history\.state, '', next\)\s*\}, \[\]\)/, '只在挂载时执行一次，用 replaceState 不产生历史记录')
  assert.match(wb, /return changed \? `\$\{url\.pathname\}\$\{url\.search\}\$\{url\.hash\}` : null/, '其余 query 与 hash 原样保留')
  // 与已有源码断言同一做法：从 Workbench.tsx 取出这个纯函数实际跑一遍
  const body = wb.match(/function stripOneShotQuery\([^\n]*\): string \| null \{\n((?:  [^\n]*\n)+)\}/)?.[1]
  assert.ok(body, '应能定位到 stripOneShotQuery 的函数体')
  const ONE_SHOT_QUERY_KEYS = ['panel', 'edit']
  const strip = new Function('ONE_SHOT_QUERY_KEYS', `return (href, keys = ONE_SHOT_QUERY_KEYS) => {\n${body}}`)(ONE_SHOT_QUERY_KEYS)
  assert.equal(strip('http://localhost:5173/workbench/p1?panel=scene&tab=2#top'), '/workbench/p1?tab=2#top')
  assert.equal(strip('http://localhost:5173/workbench/p1?edit=1'), '/workbench/p1')
  assert.equal(strip('http://localhost:5173/workbench/p1?panel=review&edit=1'), '/workbench/p1')
  assert.equal(strip('http://localhost:5173/workbench/p1?tab=2'), null, '没有一次性参数就不动地址栏')
})
