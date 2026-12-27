/**
 * 第三轮 · 工作台时间线实时联动专项。
 *
 * 覆盖五项：
 *  1. 实时模式优先使用运行中登记的 tl.tracks（元素轨与画面双向联动、「改过」标记）；
 *  2. 成片元素时段标记只在成片模式绘制（实时模式不按成片帧率错位）；
 *  3. 同一项目内实时预览与成片互切时时间线不重挂载（保留缩放 / 搜索 / 选中）；
 *  4. 轨道静音 / 显隐控件放开多片段整轨，并如实表述为「请求 AI」；
 *  5. 实时预览态停用会被拉伸错位的成片混音波形。
 *
 * 纯函数直接行为测试；只能跑在 React 里的接线用源码断言（与仓库既有 Workbench 测试同一做法）。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { installBrowserGlobals, startViteForModules } from './support/fake-studio.mjs'

installBrowserGlobals()

const read = (rel) => readFileSync(new URL(`../src/features/workbench/${rel}`, import.meta.url), 'utf8')
const monitorSrc = () => read('components/stage/WorkbenchMonitor.tsx')

let server, mod, live, seq, rows, tooltip
before(async () => {
  server = await startViteForModules()
  mod = await server.ssrLoadModule('/src/features/workbench/components/timeline/multitrackUpgrade.ts')
  live = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  seq = await server.ssrLoadModule('/src/features/workbench/model/sequenceManifest.ts')
  rows = await server.ssrLoadModule('/src/features/workbench/components/timeline/TimelineRows.tsx')
  tooltip = await server.ssrLoadModule('/src/shared/ui/tooltip.tsx')
})
after(async () => { await server?.close() })

/* ------------------------------------------------------------------ */
/* 1. 实时模式：元素轨与画面双向联动                                    */
/* ------------------------------------------------------------------ */

const layer = { key: 'src/Title.tsx:12:3', src: 'src/Title.tsx:12:3', name: '标题', kind: 'text', ranges: [[30, 90], [150, 210]] }

function liveTrackSet() {
  const tracks = live.liveTracks([], 30, [layer])
  return mod.resolveTimelineTrackDisplay({
    liveActive: true,
    liveTracks: tracks,
    liveLayersPending: false,
    manifestStatus: 'missing',
    sequenceManifest: null,
    timelineManifest: null,
    referenceTimeline: null,
    fallbackTracks: [],
    media: { duration: 7 },
  })
}

test('实时轨道展示：登记的元素片段进入时间线，带 el: 前缀与源码位置', () => {
  const shown = liveTrackSet()
  assert.equal(shown.verified, true)
  assert.equal(shown.compositionOnly, false)
  const clips = shown.tracks.flatMap((track) => track.clips)
  assert.equal(clips.length, 2, '标题分两段出现，各画成一段')
  assert.deepEqual(clips.map((clip) => [clip.start, clip.duration]), [[1, 2], [5, 2]], '30fps：第 30–90 帧、150–210 帧')
  for (const clip of clips) {
    assert.ok(clip.id.startsWith(live.LAYER_CLIP_PREFIX), '点片段时据此认出这是画面元素')
    assert.equal(clip.src, layer.src, '「改过」标记按源码位置匹配')
  }
})

test('画面里选中元素 → 按当前轨道列表高亮它那一段；播放头不在片段里时不高亮', () => {
  const { tracks } = liveTrackSet()
  const hit = live.layerClipFor(tracks, [null, layer.src], 1.5)
  assert.ok(hit, '第一段 1–3 秒')
  assert.ok(hit.clipId.startsWith(`${live.LAYER_CLIP_PREFIX}${layer.key}@30`))
  assert.equal(seq.sequenceClipKey(hit.trackId, hit.clipId), JSON.stringify([hit.trackId, hit.clipId]))
  assert.ok(live.layerClipFor(tracks, [layer.src], 6), '第二段 5–7 秒')
  assert.equal(live.layerClipFor(tracks, [layer.src], 4), null, '两段之间（3–5 秒）没有这一段')
  // 成片清单恢复出的轨道没有 el: 片段，按它匹配不到 —— 所以实时模式不能优先用它
  const native = [{ id: 'live:native:main:1', name: '主轨', category: 'scene', clips: [{ id: 'seq:x:0', name: '主轨', kind: 'shape', start: 0, duration: 7 }] }]
  assert.equal(live.layerClipFor(native, [layer.src], 1.5), null)
})

test('实时轨道采集未完成或确实没有轨道：保留真实状态，不拿成片轨道冒充', () => {
  const base = {
    liveActive: true, liveTracks: [], sequenceManifest: null, timelineManifest: null,
    referenceTimeline: null, fallbackTracks: [], media: { duration: 7 },
  }
  assert.deepEqual(
    mod.resolveTimelineTrackDisplay({ ...base, liveLayersPending: true, manifestStatus: 'missing' }),
    { tracks: [], verified: true, compositionOnly: false },
    '还在采集：不算「只有整片」',
  )
  assert.deepEqual(
    mod.resolveTimelineTrackDisplay({ ...base, liveLayersPending: false, manifestStatus: 'missing' }),
    { tracks: [], verified: true, compositionOnly: true },
    '采集完仍无轨道：如实标为当前工程没有独立轨道',
  )
})

test('WorkbenchMonitor：实时模式优先 tl.tracks，成片清单只在 tl.tracks 为空时兜底', () => {
  const src = monitorSrc()
  assert.match(
    src,
    /const liveTracks = tl\?\.meta \? \(tl\.tracks\.length > 0 \? tl\.tracks : nativeTimeline\?\.tracks \?\? NO_TRACKS\) : NO_TRACKS/,
    '运行中登记的轨道优先；成片清单只兜底',
  )
  assert.match(src, /liveActive: Boolean\(tl\?\.meta\),\s*liveTracks,/, '展示判定读上面这份轨道')
  assert.doesNotMatch(src, /liveTracks: tl\?\.meta \? \(nativeTimeline\?\.tracks \?\? tl\.tracks\)/, '不再把成片清单排在实时轨道前面')
  /* externalPick 按时间线实际展示的轨道列表匹配，画面选元素才能高亮到轨道上的那一段 */
  assert.match(src, /layerClipFor\(monitorTracks, tl\.selection\.element\.chain\.slice\(tl\.selection\.element\.level\)/)
  assert.doesNotMatch(src, /layerClipFor\(tl\.tracks,/, '不按未经兜底的 tl.tracks 匹配')
  assert.match(src, /changed=\{tl\?\.meta \? tl\.changed : undefined\}/, '「改过的元素」标记在实时模式持续生效')
  assert.match(src, /onClipPick=\{tl \? \(clip, _track, atSeconds\) => \{[\s\S]*?clip\.id\.startsWith\(LAYER_CLIP_PREFIX\)[\s\S]*?tl\.selectSource\(/, '点元素片段 → 在画面里选中它')
})

/* ------------------------------------------------------------------ */
/* 2. 元素时段标记只在成片模式绘制                                      */
/* ------------------------------------------------------------------ */

test('WorkbenchMonitor：成片元素时段标记加 !tl?.meta 守卫', () => {
  const src = monitorSrc()
  assert.match(
    src,
    /marker=\{!tl\?\.meta && inspector\.target\?\.kind === 'element' && inspector\.target\.element\.placement \? \{/,
    '实时模式不按成片帧率在实时轨上画标记',
  )
  const marker = src.slice(src.indexOf('marker={!tl?.meta'), src.indexOf('label: inspector.target.element.label'))
  assert.match(marker, /placement\.startFrame \/ \(timelineFps \|\| DEFAULT_TIMELINE_FPS\)/, '成片模式仍按成片帧率换算')
})

/* ------------------------------------------------------------------ */
/* 3. 实时与成片互切保留时间线视野                                      */
/* ------------------------------------------------------------------ */

test('WorkbenchTimeline 只按 projectId 作 key：同项目内实时 / 成片互切与换版不重挂载', () => {
  const src = monitorSrc()
  // 片带与画面使用同一预览对象，切换预览时保留项目级的轨道状态。
  assert.match(src, /<MonitorVisual\b[\s\S]*?viewedPreview=\{(\w+)\}[\s\S]*?<WorkbenchTimeline[\s\S]*?key=\{projectId\} videoUrl=\{filmstripAvailable \? \1\?\.file \?\? '' : ''\}/)
  assert.doesNotMatch(src, /key=\{viewedPreview\?\.id \?\? 'live'\}/, '不再按成片 id 重挂载（会清掉缩放、搜索与选中）')
  assert.match(src, /persistKey=\{projectId \|\| undefined\}/, '抽屉收起状态仍按项目记忆，与 key 同一口径')
})

/* ------------------------------------------------------------------ */
/* 4. 轨道静音 / 显隐：放开多片段整轨，如实表述为请求 AI                 */
/* ------------------------------------------------------------------ */

const source = { origin: 'film', version: 3, sourceHash: 'hash-v3' }

test('planTrackAction：单片段轨道仍按片段身份精确定位', () => {
  const track = { id: 'title', name: '标题', clips: [{ id: 'sub', name: '副标题', start: 1, duration: 2 }] }
  const request = mod.planTrackAction('toggle-visibility', track, source)
  assert.equal(request.label, '隐藏轨道')
  assert.equal(request.trackId, 'title')
  assert.deepEqual(request.span, { start: 1, end: 3 })
  assert.deepEqual(request.selection, {
    sourceHash: 'hash-v3', version: 3,
    clip: { origin: 'film', trackId: 'title', trackName: '标题', clipId: 'sub', clipName: '副标题' },
  })
  assert.equal(mod.planTrackAction('toggle-muted', { ...track, muted: true }, source).label, '取消静音')
  assert.equal(mod.planTrackAction('toggle-visibility', { ...track, hidden: true }, source).label, '显示轨道')
})

test('planTrackAction：多片段整轨也能提交，简报列出该轨全部片段名，按整轨出现时段', () => {
  const track = {
    id: 'voice', name: '旁白',
    clips: [
      { id: 'a', name: '开场旁白', start: 1, duration: 2 },
      { id: 'b', name: '卖点旁白', start: 6, duration: 3 },
      { id: 'c', name: '开场旁白', start: 9.5, duration: 0.5 },
    ],
  }
  const request = mod.planTrackAction('toggle-muted', track, source)
  assert.ok(request, '多片段轨道不再被拒绝')
  assert.equal(request.label, '静音轨道')
  assert.equal(request.trackId, 'voice')
  assert.deepEqual(request.span, { start: 1, end: 10 }, '从第一段起点到最后一段终点')
  assert.match(request.brief, /整条轨道执行「静音轨道」/)
  assert.match(request.brief, /涉及片段：开场旁白、卖点旁白。/, '列出全部片段名，重名只列一次')
  assert.doesNotMatch(request.brief, /开场旁白、卖点旁白、开场旁白/)
  assert.equal(request.selection, undefined, '成片来源：单个片段 ID 指代不了整轨，按时间段提交，不冒充 trackClip')
  assert.equal(request.selection?.clip, undefined)

  const liveRequest = mod.planTrackAction('toggle-visibility', track, { ...source, origin: 'live', liveDurationMs: 12000 })
  assert.deepEqual(liveRequest.selection, { version: 3, sourceHash: 'hash-v3', liveDurationMs: 12000 }, '实时工作稿可长于上一版成片：带工作稿时长')
  assert.match(liveRequest.brief, /隐藏轨道/)
  // 缺失或无效的工作稿时长应阻断操作，不能回退到成片范围
  assert.equal(mod.planTrackAction('toggle-visibility', track, { ...source, origin: 'live' }), null)
  assert.equal(mod.planTrackAction('toggle-visibility', track, { ...source, origin: 'live', liveDurationMs: 12000.4 }), null)
  // 锁定或空轨无从下手
  for (const row of [{ ...track, locked: true }, { ...track, clips: [] }]) {
    assert.equal(mod.planTrackAction('toggle-visibility', row, source), null)
    assert.equal(mod.planTrackAction('toggle-visibility', row, { ...source, origin: 'live', liveDurationMs: 12000 }), null)
  }
  assert.equal(mod.planTrackAction('toggle-visibility', track, { ...source, sourceHash: '' }), null)
})

test('TrackControls：多片段轨道也有静音 / 显隐按钮，提示与无障碍标签写明是请求 AI', () => {
  const rowsSrcOf = () => read('components/timeline/TimelineRows.tsx')
  const track = { id: 'voice', name: '旁白', clips: [
    { id: 'a', name: '开场旁白', start: 1, duration: 2 },
    { id: 'b', name: '卖点旁白', start: 6, duration: 3 },
  ] }
  const render = (row, extra = {}) => renderToStaticMarkup(createElement(tooltip.TooltipProvider, null,
    createElement(rows.TrackControls, {
      track: row, title: row.name, audio: true, disabled: false, onTrackAction: () => {}, ...extra,
    }),
  ))
  const html = render(track)
  assert.match(html, /wb-tl-track-ctl/, '多片段轨道不再是只读状态列')
  assert.match(html, /aria-label="请求 AI 静音「旁白」"/)
  assert.match(html, /aria-label="请求 AI 隐藏轨道「旁白」"/)
  // 悬浮提示文案：收起时不渲染，从源码断言
  assert.match(rowsSrcOf(), /track\.muted \? '请求 AI 取消这条轨的静音' : '请求 AI 静音这条轨'/)
  assert.match(rowsSrcOf(), /track\.hidden \? '请求 AI 显示这条轨' : '请求 AI 隐藏这条轨'/)
  assert.match(rowsSrcOf(), /const viaAi = '确认后交给 AI 修改工程源码，不是即时开关'/)
  assert.match(rowsSrcOf(), /<HintTooltip side="top" label=\{reason \|\| `\$\{tip\}（\$\{viaAi\}）`\}/)
  assert.doesNotMatch(rowsSrcOf(), /交给 AI 确认后生效/, '旧提示不够直白')
  assert.match(render({ ...track, muted: true, hidden: true }), /请求 AI 取消静音「旁白」/)
  assert.match(render({ ...track, muted: true, hidden: true }), /请求 AI 显示轨道「旁白」/)
  assert.match(render(track, { audio: false }), /^(?!.*toggle-muted).*$/s, '非音频轨没有静音键')

  for (const [caseHtml, reason] of [
    [render(track, { onTrackAction: undefined }), '轨道尚未核对'],
    [render({ ...track, clips: [] }), '轨道没有可调整的片段'],
    [render(track, { blockedReason: '制作中' }), '制作中'],
  ]) {
    assert.equal(caseHtml.match(/aria-disabled="true"/g)?.length, 2)
    assert.match(caseHtml, /wb-tl-track-ctl/)
    assert.ok(caseHtml.includes(reason))
  }
  // 锁定：按钮在但不可点，并说明原因
  const locked = render({ ...track, locked: true })
  assert.match(locked, /aria-disabled="true"/)
  assert.match(locked, /轨道已锁定，不能切换/)
})

test('TimelineRows / WorkbenchMonitor：不再按片段数拦截整轨操作，确认条按轨道 id 复核', () => {
  const rowsSrc = read('components/timeline/TimelineRows.tsx')
  assert.doesNotMatch(rowsSrc, /track\.clips\.length !== 1/, '放开单片段限制')
  assert.match(rowsSrc, /if \(!reason\) onTrackAction\?\.\(kind, track\)/, '有禁用原因时不可提交')
  assert.match(rowsSrc, /aria-label=\{`\$\{title\}轨道控制`\}/)

  const src = monitorSrc()
  assert.doesNotMatch(src, /pendingRow && actionSource && pendingRow\.clips\.length === 1/, '确认条复核不再要求恰好一个片段')
  assert.match(src, /pendingRow = pendingTrack && monitorTracks\.find\(row => row\.id === pendingTrack\.trackId\)/, '按轨道 id 找回当前轨道')
  assert.match(
    src,
    /currentRequest = pendingTrack && pendingRow && trackActionSource\s*&& !\(pendingRow\.clips\.length === 1 && hasAmbiguousClip\(monitorTracks, pendingRow, pendingRow\.clips\[0\]\)\)\s*\? planTrackAction\(pendingTrack\.action, pendingRow, trackActionSource\) : null/,
    '每次渲染按当前轨道重算；单片段轨道仍排除同名同时段的歧义片段',
  )
  assert.match(
    src,
    /onTrackAction=\{actionSource && trackActionSource \? \(action, track\) => \{[\s\S]*?if \(!track\.clips\.length\) return[\s\S]*?planTrackAction\(action, track, trackActionSource\)/,
    '多片段轨道可发起；空轨不发',
  )
  assert.match(
    src,
    /const trackActionSource = actionSource && tl\?\.meta\s*\? \{ \.\.\.actionSource, liveDurationMs: Math\.round\(tl\.duration \* 1000\) \} : actionSource/,
    '实时模式带上工作稿时长',
  )
  assert.match(src, /timelineOpsCapability=\{tl\?\.meta \? undefined : timelineOpsCapability\}/)
})

/* ------------------------------------------------------------------ */
/* 5. 实时预览态停用成片混音波形                                        */
/* ------------------------------------------------------------------ */

test('WorkbenchTimeline：实时预览下不解码上次成片的混音波形，只留干净的轨道条', () => {
  const timeline = read('components/WorkbenchTimeline.tsx')
  assert.match(timeline, /filmMix = true, onTrackAction,?\s*\}: WorkbenchTimelineProps\)/)
  assert.match(
    timeline,
    /useAudioPeaks\(videoUrl, filmMix && \(hasAudioTrack \|\| !!originalReview\?\.auditAudio\) && !disabled && limit > 0 && limit <= 600\)/,
    'filmMix=false 时不去解码成片音频',
  )
  assert.doesNotMatch(timeline, /useAudioPeaks\(videoUrl, hasAudioTrack &&/, '不再无条件解码')
  assert.match(timeline, /audioPeaks\.status === 'ready' && \(/, '没有解码结果就不画混音行')
  assert.match(monitorSrc(), /filmMix=\{!tl\?\.meta\}/, '监看器在实时模式关掉成片混音')
  assert.match(monitorSrc(), /previewNote=\{tl \? '上次出片' : undefined\}/, '视频来源如实标为上次出片')
})
