import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R5 F3：发送语义两态（契约 §12.1）、结构化范围 scope（§12.2）、旧选区不复活、回显核对。 */
let server, plan, ev, ovr
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  plan = await server.ssrLoadModule('/src/features/chat/model/sendPlan.ts')
  ev = await server.ssrLoadModule('/src/features/workbench/services/workbenchTargetEvaluator.ts')
  ovr = await server.ssrLoadModule('/src/features/chat/components/leibox/leiboxOverrides.ts')
})
after(async () => { await server?.close() })

/* ── F3-1 两态 ── */
test('无任何显式选择：默认修改工程（不再有「普通对话」）', () => {
  const p = plan.resolveSendPlan({ targetSnapshot: null })
  assert.deepEqual(p, { kind: 'modify', scope: 'project', target: null })
  assert.equal(plan.selectedComposeMode(null, undefined), 'modify')
  assert.equal(plan.messageModeFor(p), undefined, '修改不带 mode')
})

test('只提问：草稿级或快照级选择都得到 ask，请求体带 mode:"ask"', () => {
  const a = plan.resolveSendPlan({ targetSnapshot: null, draftIntent: 'query' })
  assert.deepEqual(a, { kind: 'ask' })
  assert.equal(plan.messageModeFor(a), 'ask')
  const b = plan.resolveSendPlan({ targetSnapshot: { scope: 'selection', version: 3, intentAction: 'query' }, draftIntent: 'modify' })
  assert.equal(b.kind, 'ask', '快照里的意图优先')
})

test('只提问永远赢：确认整片、缺项目、本地草稿都不拦提问', () => {
  for (const extra of [{ continuationScopeMode: 'whole_confirmed' }, { continuationScopeMode: 'target_required' }, { hasProject: false }, { isServerSession: false }]) {
    assert.equal(plan.resolveSendPlan({ targetSnapshot: null, draftIntent: 'query', ...extra }).kind, 'ask', JSON.stringify(extra))
  }
})

test('未选局部目标不再硬锁输入框，仅保留缺项目 / 会话未保存拦截态', () => {
  assert.deepEqual(plan.resolveSendPlan({ targetSnapshot: null, continuationScopeMode: 'target_required' }), { kind: 'modify', scope: 'project', target: null })
  assert.deepEqual(plan.resolveSendPlan({ targetSnapshot: null, hasProject: false }), { kind: 'blocked', reason: 'missing_project' })
  assert.deepEqual(plan.resolveSendPlan({ targetSnapshot: null, isServerSession: false }), { kind: 'blocked', reason: 'unsaved_session' })
})

test('局部目标按快照真实 scope：selection → target，project 快照 → 整片', () => {
  assert.equal(plan.resolveSendPlan({ targetSnapshot: { scope: 'selection', version: 3 } }).scope, 'target')
  assert.equal(plan.resolveSendPlan({ targetSnapshot: { scope: 'project', version: 3 } }).scope, 'project')
})

test('占位词随模式；文案里不再出现「普通对话」', () => {
  assert.equal(plan.composerPlaceholderFor('modify'), '描述要怎么改…')
  assert.equal(plan.composerPlaceholderFor('ask'), '问点什么…')
  for (const p of [{ kind: 'ask' }, { kind: 'modify', scope: 'project', target: null }, { kind: 'blocked', reason: 'missing_target' }]) {
    assert.doesNotMatch(JSON.stringify(plan.describeSendPlan(p)), /普通对话|这次不改工程/)
  }
})

/* ── F3-4 scope 组装（§12.2） ── */
test('时间段 → timeRange 毫秒', () => {
  const r = ev.buildCreationScope({ kind: 'timeRange', baseVersion: 3, span: { start: 1.039, end: 2.113 } })
  assert.deepEqual(r, { ok: true, scope: { kind: 'timeRange', baseVersion: 3, timeRange: { startMs: 1039, endMs: 2113 } } })
})

test('引用帧 → frame：atMs + 画面尺寸，不带 region', () => {
  const r = ev.buildCreationScope({ kind: 'frame', baseVersion: 3, atSeconds: 1.5, frameWidth: 1920, frameHeight: 1080 })
  assert.deepEqual(r.scope, { kind: 'frame', baseVersion: 3, atMs: 1500, frameWidth: 1920, frameHeight: 1080 })
})

test('框选：F2 给的像素区域直传（夹在画面内）', () => {
  const r = ev.buildCreationScope({ kind: 'region', baseVersion: 3, atSeconds: 1.5, regionPx: { x: 640, y: 300, width: 420, height: 260 }, frameWidth: 1920, frameHeight: 1080 })
  assert.deepEqual(r.scope.region, { x: 640, y: 300, width: 420, height: 260 })
  assert.equal(r.scope.atMs, 1500)
  const edge = ev.buildCreationScope({ kind: 'region', baseVersion: 3, atSeconds: 0, regionPx: { x: 1800, y: 1000, width: 400, height: 300 }, frameWidth: 1920, frameHeight: 1080 })
  assert.deepEqual(edge.scope.region, { x: 1800, y: 1000, width: 120, height: 80 })
})

test('框选：只有归一化 bbox 时按视频像素换算', () => {
  const r = ev.buildCreationScope({ kind: 'region', baseVersion: 3, atSeconds: 2, bboxNorm: { x: 0.25, y: 0.5, w: 0.5, h: 0.25 }, frameWidth: 1920, frameHeight: 1080 })
  assert.deepEqual(r.scope.region, { x: 480, y: 540, width: 960, height: 270 })
})

test('缺必填字段：明确报错，不发残缺范围', () => {
  assert.equal(ev.buildCreationScope({ kind: 'frame', baseVersion: 3, atSeconds: null, frameWidth: 1920, frameHeight: 1080 }).ok, false)
  assert.equal(ev.buildCreationScope({ kind: 'frame', baseVersion: 3, atSeconds: 1, frameWidth: 0, frameHeight: 1080 }).ok, false)
  assert.equal(ev.buildCreationScope({ kind: 'region', baseVersion: 3, atSeconds: 1, frameWidth: 1920, frameHeight: 1080 }).ok, false)
  assert.equal(ev.buildCreationScope({ kind: 'timeRange', baseVersion: 3, span: { start: 2, end: 2 } }).ok, false)
  assert.equal(ev.buildCreationScope({ kind: 'timeRange', baseVersion: 0, span: { start: 0, end: 1 } }).ok, false)
})

/* ── F3-3 旧选区不复活 ── */
test('目标身份：项目 / 视频 / 版本全对上才适用，任一不符或无从核对即作废', () => {
  const saved = { projectId: 'p1', visualId: 'scene:v3', version: 3 }
  assert.equal(ev.targetStillApplies(saved, { projectId: 'p1', visualId: 'scene:v3', version: 3 }), true)
  assert.equal(ev.targetStillApplies(saved, { projectId: 'p1', visualId: 'scene:v3', version: 4 }), false, '切版本')
  assert.equal(ev.targetStillApplies(saved, { projectId: 'p2', visualId: 'scene:v3', version: 3 }), false, '换项目')
  assert.equal(ev.targetStillApplies(saved, { projectId: 'p1', visualId: 'scene:v2', version: 3 }), false, '换视频')
  assert.equal(ev.targetStillApplies({ projectId: 'p1', visualId: undefined, version: 3 }, { projectId: 'p1', visualId: 'scene:v3', version: 3 }), false, '旧草稿缺身份')
})

/* ── F3-7 回显核对 ── */
test('回显 scope：一致 / 1 帧内误差不报；种类、版本、时间、区域不同就报；旧后端不回显不判', () => {
  const sent = { kind: 'region', baseVersion: 3, atMs: 1500, frameWidth: 1920, frameHeight: 1080, region: { x: 640, y: 300, width: 420, height: 260 } }
  assert.equal(ev.scopeDiffers(sent, undefined), false)
  assert.equal(ev.scopeDiffers(sent, null), false)
  assert.equal(ev.scopeDiffers(sent, { ...sent, atMs: 1530 }), false)
  assert.equal(ev.scopeDiffers(sent, { ...sent, kind: 'frame', region: undefined }), true)
  assert.equal(ev.scopeDiffers(sent, { ...sent, baseVersion: 2 }), true)
  assert.equal(ev.scopeDiffers(sent, { ...sent, region: { ...sent.region, width: 900 } }), true)
  const tr = { kind: 'timeRange', baseVersion: 3, timeRange: { startMs: 1039, endMs: 2113 } }
  assert.equal(ev.scopeDiffers(tr, { ...tr, timeRange: { startMs: 0, endMs: 5000 } }), true)
  assert.equal(ev.scopeDiffers(undefined, tr), true, '整片发出却回显局部')
  assert.equal(ev.SCOPE_MISMATCH_NOTE, '实际修改范围与所选不同')
})

/* ── F3-5 请求批准下拉 / 占位词（包装层覆盖） ── */
test('包装层：隐藏权限下拉独占外层、不动工具栏；占位词三处替换', () => {
  const mk = (tag, props = {}, kids = []) => {
    const el = { tagName: tag.toUpperCase(), children: kids, parentElement: null, dataset: {}, style: {}, attrs: {}, ...props,
      setAttribute(k, v) { this.attrs[k] = v }, getAttribute(k) { return this.attrs[k] ?? null } }
    for (const k of kids) k.parentElement = el
    return el
  }
  const all = (root, pred) => { const out = []; const walk = (n) => { if (pred(n)) out.push(n); n.children.forEach(walk) }; walk(root); return out }
  const permBtn = mk('button', { textContent: '请求批准' })
  const wrap = mk('div', {}, [permBtn])
  const sendBtn = mk('button', { textContent: '' })
  const ta = mk('textarea', { placeholder: '尽管问...', className: 'composer-textarea' })
  const mirror = mk('span', { textContent: '尽管问...', className: 'text-gray-400' })
  const toolbar = mk('div', {}, [wrap, sendBtn])
  const root = mk('div', {}, [ta, mirror, toolbar])
  for (const n of all(root, () => true)) {
    n.querySelectorAll = (sel) => all(n, (c) => c !== n && (sel === 'button' ? c.tagName === 'BUTTON' : sel === 'textarea' ? c.tagName === 'TEXTAREA' : false))
    n.querySelector = (sel) => n.querySelectorAll(sel)[0] ?? null
  }
  const shadow = {
    querySelector: (sel) => sel === 'textarea.composer-textarea' ? ta : null,
    querySelectorAll: (sel) => sel === 'button' ? all(root, (c) => c.tagName === 'BUTTON') : sel === 'span.text-gray-400' ? [mirror] : [],
  }
  ovr.applyComposerOverrides(shadow, '描述要怎么改…')
  assert.equal(wrap.style.display, 'none', '下拉外层隐藏')
  assert.equal(toolbar.style.display, undefined, '工具栏不被连带隐藏')
  assert.equal(ta.placeholder, '描述要怎么改…')
  assert.equal(ta.attrs['aria-label'], '描述要怎么改…')
  assert.equal(mirror.textContent, '描述要怎么改…')
  ovr.applyComposerOverrides(shadow, '问点什么…')
  assert.equal(mirror.textContent, '问点什么…', '切模式后镜像层同步')
})
