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
  ovr = await server.ssrLoadModule('/src/features/chat/components/embedded-composer/composerOverrides.ts')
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

test('实时工作稿 v0 选择同时间段中的标题，只提交该轨身份，过期或切换来源时拦截', () => {
  const projectId = 'p', visualId = ev.liveVisualId(projectId)
  const clip = { origin: 'live', trackId: 'live:titles:1', trackName: '文字', clipId: 'hero', clipName: '主标题' }
  const ref = {
    id: ev.buildClipTargetId(visualId, clip.trackId, clip.clipId), role: 'target', kind: 'preview',
    source: { projectId, visualId, revision: 0, file: '', media: 'video' },
    timeSeconds: 0, endTimeSeconds: 2, label: '标题', clipIdentity: { ...clip, version: 0, sourceHash: 'hash1', visualId },
  }
  const snapshot = { version: 0, scope: 'selection', rangeSpan: { start: 0, end: 2 }, references: [ref] }
  const live = { version: 0, duration: 2, sourceHash: 'hash1', tracks: [
    { id: 'bg', name: '背景', clips: [{ id: 'hero', name: '海面', start: 0, duration: 2 }] },
    { id: clip.trackId, name: clip.trackName, clips: [{ id: 'hero', name: clip.clipName, start: 0, duration: 2 }] },
  ] }
  const evaluate = current => ev.evaluateExecutableLocalTarget([ref], null, null, 0, null, { projectId, snapshot, live: current })
  const result = evaluate(live)
  assert.equal(result.status, 'valid_span')
  assert.deepEqual(result.selection, { clip, sourceHash: 'hash1', version: 0 })
  const built = ev.buildCreationScope({ kind: 'trackClip', clip: result.selection.clip, span: result.span, baseVersion: 0 })
  assert.deepEqual(built.scope, { kind: 'trackClip', baseVersion: 0, clip, timeRange: { startMs: 0, endMs: 2000 } })
  assert.equal(ev.scopeDiffers(built.scope, { ...built.scope, clip: { ...clip, trackId: 'bg' } }), true)
  for (const current of [null, { ...live, version: 1 }, { ...live, sourceHash: 'hash2' }, { ...live, tracks: live.tracks.slice(0, 1) }]) {
    assert.equal(evaluate(current).status, 'unsupported_target')
  }
})

test('同名轨道和片段在消息中只显示一次，异名保留两级信息', () => {
  assert.equal(ev.clipTargetLabel('主标题', '主标题'), '主标题')
  assert.equal(ev.clipTargetLabel('字幕', '结尾'), '字幕 · 结尾')
})

test('播放器略短于成片时仍以清单末帧提交，拒绝被截短的片段引用', () => {
  const args = {
    clip: { visualId: 'v3', version: 3, trackId: 'titles', clipId: 'last', sourceHash: 'h' },
    viewedPreview: { id: 'v3', revision: 3 }, previewDuration: 1.97,
    timelineManifest: { sourceHash: 'h', tracks: [{ id: 'titles', clips: [{ id: 'last', start: 1.5, duration: 0.5 }] }] },
    rangeSpan: { start: 1.5, end: 2 },
  }
  assert.deepEqual(ev.validateClipTargetInManifest(args), { ok: true, span: args.rangeSpan })
  assert.equal(ev.validateClipTargetInManifest({ ...args, rangeSpan: { start: 1.5, end: 1.97 } }).ok, false)
  assert.equal(ev.validateClipTargetInManifest({ ...args, previewDuration: 1.6 }).ok, false)
})

test('引用必须能按轨道名、片段路径和时间在源码中区分，完全重合时不降级成整段', () => {
  const projectId = 'p', visualId = ev.liveVisualId(projectId)
  const clip = { origin: 'live', trackId: 'one', trackName: '卡片', clipId: 'a', clipName: '标记' }
  const ref = {
    id: ev.buildClipTargetId(visualId, clip.trackId, clip.clipId), role: 'target', kind: 'preview',
    source: { projectId, visualId, revision: 0, file: '', media: 'video' },
    timeSeconds: 0, endTimeSeconds: 1, label: '标记', clipIdentity: { ...clip, version: 0, sourceHash: 'v', visualId },
  }
  const snapshot = { version: 0, scope: 'selection', rangeSpan: { start: 0, end: 1 }, references: [ref] }
  const evaluate = (name, start, duration) => ev.evaluateExecutableLocalTarget([ref], null, null, 0, null, {
    projectId, snapshot, live: { version: 0, duration: 2, sourceHash: 'v', tracks: [
      { id: 'one', name: '卡片', clips: [{ id: 'a', name: '标记', start: 0, duration: 1 }] },
      { id: 'two', name, clips: [{ id: 'b', name: '标记', start, duration }] },
    ] },
  })
  assert.equal(evaluate('卡片', 0, 1).status, 'unsupported_target')
  assert.equal(evaluate('卡片', 0, 0.8).status, 'valid_span')
  assert.equal(evaluate('卡片', 0.5, 1).status, 'valid_span')
  assert.equal(evaluate('右区 · 卡片', 0, 1).status, 'valid_span')
})

test('实时批注的时间选区独立于上次成片，版本、时长或来源变化时拦截', () => {
  const projectId = 'p', visualId = ev.liveVisualId(projectId)
  const live = { version: 0, sourceHash: 'draft1', duration: 8, tracks: [] }
  const span = { start: 2.12, end: 5.32 }
  const target = {
    id: 'preview:worktree:p:2.12:5.32', kind: 'preview', role: 'target',
    timeSeconds: span.start, endTimeSeconds: span.end, source: { projectId, visualId, revision: 0 },
  }
  const snapshot = { version: 0, liveRangeHash: live.sourceHash, scope: 'selection', rangeSpan: span, references: [target] }
  const evaluate = (current, ref = target) => ev.evaluateExecutableLocalTarget(
    [ref], { id: 'last-film', revision: 0 }, null, 1, null, { projectId, snapshot, live: current })
  const result = evaluate(live)
  assert.equal(result.status, 'valid_span')
  assert.deepEqual(result.selection, { sourceHash: live.sourceHash, version: 0, liveDurationMs: 8000 })
  const input = { kind: 'timeRange', span: result.span, baseVersion: 0, liveDurationMs: result.selection.liveDurationMs }
  assert.deepEqual(ev.buildCreationScope(input).scope,
    { kind: 'timeRange', baseVersion: 0, timeRange: { startMs: 2120, endMs: 5320, liveDurationMs: 8000 } })
  assert.equal(ev.buildCreationScope({ ...input, liveDurationMs: 3000 }).ok, false)
  for (const changed of [null, { ...live, version: 1 }, { ...live, duration: 3 }, { ...live, sourceHash: 'draft2' }]) {
    assert.equal(evaluate(changed).status, 'unsupported_target')
  }
  assert.equal(evaluate(live, { ...target, timeSeconds: 1 }).status, 'unsupported_target')
  assert.equal(evaluate(live, { ...target, source: { ...target.source, projectId: 'other' } }).status, 'unsupported_target')
})

test('多条批注保留首条前的文字和后续编辑，拒绝重复、跨版本或跨来源追加', async () => {
  const { prepareTimelineNotes } = await server.ssrLoadModule('/src/features/workbench/model/timelineNotes.ts')
  const ref = { id: 'preview:a', role: 'target', source: { projectId: 'p', visualId: 'v' }, timeSeconds: 0, endTimeSeconds: 1 }
  const other = { ...ref, id: 'preview:b', timeSeconds: 1, endTimeSeconds: 2 }
  const first = prepareTimelineNotes({ text: '保留节奏' }, ref, 2, 'hash', '提高亮度')
  const draft = { text: '保留节奏\n调低亮度', targetSnapshot: { version: 2, timelineNotes: first.snapshot } }
  const append = (entry, version = 2, hash = 'hash') => prepareTimelineNotes(draft, entry, version, hash, '淡入', true)
  const added = append(other)
  assert.equal(added.text, '保留节奏\n[1] 调低亮度\n[2] 淡入')
  assert.deepEqual(added.snapshot.entries, [ref, other])
  assert.throws(() => append({ ...ref, timeSeconds: 0.0001 }), /已有批注/)
  assert.throws(() => append(other, 3), /同一版本/)
  assert.throws(() => append(other, 2, 'changed'), /同一版本/)
  assert.throws(() => append({ ...other, source: { ...ref.source, visualId: 'worktree:p' } }), /同一版本/)
  draft.text = '改过整段原文'
  assert.throws(() => append(other), /原文已变化/)
})

test('混合片段和时间段的批注按顺序恢复并复核，第一处失效也阻止整批发送', () => {
  const projectId = 'p', visualId = ev.liveVisualId(projectId)
  const source = { projectId, visualId, revision: 0, media: 'video', file: '' }
  const clip = { trackId: 't', trackName: '文字', clipId: 'title', clipName: '标题' }
  const first = { id: ev.buildClipTargetId(visualId, 't', 'title'), role: 'target', kind: 'preview', source, timeSeconds: 0, endTimeSeconds: 2,
    clipIdentity: { ...clip, version: 0, sourceHash: 'hash', visualId } }
  const last = { id: 'preview:worktree:p:1:3', role: 'target', kind: 'preview', source, timeSeconds: 1, endTimeSeconds: 3 }
  const live = { version: 0, duration: 4, sourceHash: 'hash', tracks: [
    { id: 't', name: '文字', clips: [{ id: 'title', name: '标题', start: 0, duration: 2 }] },
  ] }
  const evaluate = (current, entries = [first, last]) => ev.evaluateExecutableLocalTarget([last], null, null, 0, null, {
    projectId, live: current, snapshot: { version: 0, scope: 'selection', references: [last],
      timelineNotes: { sourceHash: 'hash', entries: structuredClone(entries) } },
  })
  const result = evaluate(live)
  assert.equal(result.status, 'valid_annotations')
  assert.deepEqual(result.scopes[0].clip, { ...clip, origin: 'live' })
  assert.deepEqual(result.scopes[1].timeRange, { startMs: 1000, endMs: 3000, liveDurationMs: 4000 })
  for (const changed of [null, { ...live, tracks: [] }, { ...live, duration: 2 }, { ...live, sourceHash: 'new' }]) {
    assert.equal(evaluate(changed).status, 'unsupported_target')
  }
  assert.equal(evaluate(live, [last, last]).status, 'unsupported_target')
  assert.equal(evaluate(live, [{ ...first, source: { ...source, projectId: 'other' } }, last]).status, 'unsupported_target')
  const scope = { kind: 'annotations', baseVersion: 0, items: result.scopes.map((scope, i) => ({ scope, instruction: String(i) })) }
  const echoed = structuredClone(scope)
  assert.equal(ev.scopeDiffers(scope, echoed), false)
  echoed.items[0].scope.clip.trackId = 'other'
  assert.equal(ev.scopeDiffers(scope, echoed), true)
  assert.equal(ev.scopeDiffers(scope, { ...scope, items: scope.items.slice(1) }), true)
})

test('成片和工作稿均按原文序号组装区域、选区、区域，截图与范围分开传递', () => {
  for (const liveMode of [false, true]) {
    const projectId = 'demo'
    const version = liveMode ? 0 : 4
    const visualId = liveMode ? ev.liveVisualId(projectId) : 'scene:4'
    const source = { projectId, visualId, revision: version, media: 'video', file: '' }
    const duration = 4, sourceHash = 'abc'
    const live = liveMode ? { version, sourceHash, duration, tracks: [] } : null
    const visual = liveMode ? null : { id: visualId, revision: version, origin: 'scene' }
    const region = (id, x) => ({
      id, source, role: 'target', kind: 'preview', timeSeconds: 1, label: '区域',
      bbox: { x: x / 1000, y: 0.1, w: 0.2, h: 0.2 },
      capture: { source: liveMode ? 'live' : 'film', kind: 'region', atMs: 1000, frameWidth: 1000, frameHeight: 500,
        region: { x, y: 50, width: 200, height: 100 } },
    })
    const first = region('first', 0), last = region('last', 700)
    const span = { id: 'span', source, role: 'target', kind: 'preview', timeSeconds: 0.3, endTimeSeconds: 3 }
    const images = { first: 'data:image/jpeg;base64,AAAA', last: 'data:image/jpeg;base64,BBBB' }
    const check = (entries, noteImages = images, current = live) => {
      const target = entries.at(-1)
      return ev.evaluateExecutableLocalTarget([target], visual, null, duration, null, {
        projectId, sourceHash, live: current, snapshot: { scope: 'selection', version, references: [target],
          timelineNotes: { sourceHash, entries }, noteImages },
      })
    }
    const result = check([first, span, last])
    assert.equal(result.status, 'valid_annotations')
    assert.deepEqual(result.frames.map(f => [f.index, f.image]), [[1, images.first], [3, images.last]])
    assert.deepEqual(result.scopes.map(s => s.kind), ['region', 'timeRange', 'region'])
    assert.equal(result.scopes[0].live?.liveDurationMs, liveMode ? 4000 : undefined)
    assert.equal(result.scopes[1].timeRange.liveDurationMs, liveMode ? 4000 : undefined)
    assert.deepEqual(result.scopes[2].region, last.capture.region)
    assert.doesNotMatch(JSON.stringify(result.scopes), /base64/)
    assert.equal(check([first, span]).status, 'valid_annotations')
    assert.equal(check([span, last]).status, 'valid_annotations')
    assert.equal(check([first, span], {}).status, 'unsupported_target')
    assert.equal(check([first, region('duplicate', 0)]).status, 'unsupported_target')
    assert.equal(check([{ ...first, bbox: last.bbox }, last]).status, 'unsupported_target')
    assert.equal(check([{ ...first, capture: { ...first.capture, source: liveMode ? 'film' : 'live' } }, span]).status, 'unsupported_target')
    assert.equal(check([{ ...first, timeSeconds: 2 }, span]).status, 'unsupported_target')
    assert.equal(check([region('first', 999), last]).status, 'unsupported_target')
    if (liveMode) assert.equal(check([first, last], images, { ...live, sourceHash: 'moved' }).status, 'unsupported_target')
  }
})

test('多区域草稿保持图片归属，大图不会绕过草稿容量限制', async () => {
  const { persistDraft, loadPersistedDraft } = await server.ssrLoadModule('/src/features/chat/model/draft/draftPersistence.ts')
  const { isEquivalentSnapshot } = await server.ssrLoadModule('/src/features/chat/model/draft/draftEquivalence.ts')
  const storage = globalThis.localStorage
  const store = new Map()
  globalThis.localStorage = { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) }
  try {
    const snapshot = { scope: 'selection', version: 1, noteImages: { a: 'a', b: 'b' } }
    assert.equal(isEquivalentSnapshot(snapshot, structuredClone(snapshot)), true)
    assert.equal(isEquivalentSnapshot(snapshot, { ...snapshot, noteImages: { a: 'b', b: 'a' } }), false)
    const draft = { text: '[1] 调整位置\n[2] 调低亮度', targetSnapshot: snapshot, attachments: [] }
    persistDraft('s', draft)
    assert.deepEqual(loadPersistedDraft('s').targetSnapshot.noteImages, snapshot.noteImages)
    snapshot.noteImages.a = 'a'.repeat(8192)
    persistDraft('s', draft)
    assert.equal(loadPersistedDraft('s').targetSnapshot.noteImages, undefined)
    assert.equal(loadPersistedDraft('s').text, draft.text)
  } finally {
    if (storage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = storage
  }
})

test('纯实时草稿 v0 的 region 与 frame 支持 buildCreationScope，非 live 仍拒绝 v0', () => {
  const liveBase = { version: 0, sourceHash: 'h0', live: true }
  const region = ev.buildCreationScope({
    kind: 'region',
    baseVersion: 0,
    atSeconds: 31.4,
    regionPx: { x: 100, y: 80, width: 400, height: 220 },
    frameWidth: 1920,
    frameHeight: 1080,
    annotationBase: liveBase,
  })
  assert.equal(region.ok, true)
  assert.equal(region.scope.baseVersion, 0)
  assert.deepEqual(region.scope.region, { x: 100, y: 80, width: 400, height: 220 })
  const frame = ev.buildCreationScope({
    kind: 'frame',
    baseVersion: 0,
    atSeconds: 12.5,
    frameWidth: 1920,
    frameHeight: 1080,
    annotationBase: liveBase,
  })
  assert.equal(frame.ok, true)
  assert.equal(frame.scope.baseVersion, 0)
  assert.equal(ev.buildCreationScope({
    kind: 'region',
    baseVersion: 0,
    atSeconds: 31.4,
    regionPx: { x: 100, y: 80, width: 400, height: 220 },
    frameWidth: 1920,
    frameHeight: 1080,
  }).ok, false)
  assert.equal(ev.buildCreationScope({
    kind: 'frame',
    baseVersion: 0,
    atSeconds: 12.5,
    frameWidth: 1920,
    frameHeight: 1080,
  }).ok, false)
})

test('纯实时草稿 v0（viewedPreview=null）框选批注与无批注单帧均可评估通过，版本或哈希变化则拦截', () => {
  const projectId = 'p-live'
  const visualId = ev.liveVisualId(projectId)
  const image = 'data:image/jpeg;base64,LIVE'
  const live = { version: 0, sourceHash: 'h0', duration: 60, tracks: [] }
  const entry = {
    id: `preview:${visualId}:live:31400:100,80,400,220`,
    role: 'target',
    kind: 'preview',
    source: { projectId, visualId, revision: 0, media: 'video', file: '' },
    timeSeconds: 31.4,
    bbox: { x: 100 / 1920, y: 80 / 1080, w: 400 / 1920, h: 220 / 1080 },
    label: '工作稿 · 0:31.4 · 框选区域',
    capture: { kind: 'region', source: 'live', atMs: 31400, frameWidth: 1920, frameHeight: 1080, region: { x: 100, y: 80, width: 400, height: 220 } },
  }
  const noteSnap = {
    version: 0,
    scope: 'selection',
    pinned: true,
    timelineNotes: { sourceHash: 'h0', entries: [entry] },
    noteImages: { [entry.id]: image },
    previewImage: image,
    references: [entry],
  }
  const noteResult = ev.evaluateExecutableLocalTarget([entry], null, { id: entry.id, image }, 60, null, {
    projectId, snapshot: noteSnap, sourceHash: null, live,
  })
  assert.equal(noteResult.status, 'valid_frame')
  assert.deepEqual(noteResult.annotationBase, { version: 0, sourceHash: 'h0', live: true })
  assert.equal(ev.evaluateExecutableLocalTarget([entry], null, { id: entry.id, image }, 60, null, {
    projectId, snapshot: noteSnap, sourceHash: null, live: { ...live, sourceHash: 'moved' },
  }).status, 'unsupported_target')

  const frameRef = {
    id: `preview:${visualId}:live:12500:`,
    role: 'target',
    kind: 'preview',
    source: { projectId, visualId, revision: 0, media: 'video', file: '' },
    timeSeconds: 12.5,
    label: '工作稿 · 0:12.5',
  }
  const frameSnap = { version: 0, scope: 'scene', pinned: true, previewImage: image, references: [frameRef] }
  const frameResult = ev.evaluateExecutableLocalTarget([frameRef], null, { id: frameRef.id, image }, 60, null, {
    projectId, snapshot: frameSnap, sourceHash: null, live,
  })
  assert.equal(frameResult.status, 'valid_frame')
  assert.deepEqual(frameResult.annotationBase, { version: 0, sourceHash: 'h0', live: true })
  assert.equal(ev.evaluateExecutableLocalTarget([frameRef], null, { id: 'other', image }, 60, null, {
    projectId, snapshot: frameSnap, sourceHash: null, live,
  }).status, 'unsupported_target')
  assert.equal(ev.evaluateExecutableLocalTarget([frameRef], null, { id: frameRef.id, image }, 60, null, {
    projectId, snapshot: frameSnap, sourceHash: null, live: { ...live, version: 1 },
  }).status, 'unsupported_target')
})
