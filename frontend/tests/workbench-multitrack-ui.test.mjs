/**
 * 工作台多轨时间线与旧项目主动多轨化（拆为多轨）定向单元测试：
 * - detail=composition 身份核对后隐藏误导的「轨道未核对」与重复 Main 占位轨，显示「无独立轨道」
 * - 其他未核对情形（detail=limited/unavailable、sourceHash 不匹配/缺失、清单缺失等）保留真实未核对提示
 * - 「拆为多轨」仅对当前可改工程开放，保护历史版本、未确认基准、非场景产物、只读讨论模式、忙碌态与局部目标冲突
 * - 预填修改要求保留画面与时序，不自动提交、不清空用户输入、重复触发不重复拼接
 * - 原版双栏、轨名选段、引用给 AI 与轨道确认
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

let server
let mod

before(async () => {
  server = await createServer({
    root,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  mod = await server.ssrLoadModule('/src/features/workbench/components/timeline/multitrackUpgrade.ts')
})

after(async () => {
  await server?.close()
})

const makeCompositionManifest = (over = {}) => ({
  schemaVersion: 2,
  detail: 'composition',
  artifactPath: 'renders/v1.mp4',
  sourceHash: 'hash-v1',
  fps: 30,
  durationSeconds: 10,
  tracks: [
    {
      id: 'composition',
      name: '成片（无独立序列）',
      clips: [{ id: 'composition', name: 'Main', kind: 'video', start: 0, duration: 10 }],
    },
  ],
  ...over,
})

const makeMultiTrackManifest = (over = {}) => ({
  schemaVersion: 2,
  detail: 'sequences',
  artifactPath: 'renders/v2.mp4',
  sourceHash: 'hash-v2',
  fps: 30,
  durationSeconds: 10,
  tracks: [
    {
      id: 'track-scene',
      name: '主画面',
      clips: [
        { id: 'c1', name: '开场镜头', kind: 'video', start: 0, duration: 4 },
        { id: 'c2', name: '核心演示', kind: 'video', start: 4, duration: 6 },
      ],
    },
    {
      id: 'track-text',
      name: '主标题文字',
      clips: [{ id: 't1', name: '产品标题', kind: 'text', start: 0.5, duration: 3 }],
    },
  ],
  ...over,
})

test('isConfirmedCompositionOnlyManifest：仅当 detail=composition 且与当前视频身份一致时确认整片', () => {
  const m = makeCompositionManifest()
  assert.equal(
    mod.isConfirmedCompositionOnlyManifest(m, { artifactPath: 'renders/v1.mp4', sourceHash: 'hash-v1', duration: 10 }),
    true,
  )
  // 旧视频无 sceneFilmMeta.sourceHash 时，artifactPath 与时长一致同样成立（与 manifestMatches 同口径）
  assert.equal(
    mod.isConfirmedCompositionOnlyManifest(
      makeCompositionManifest({ sourceHash: undefined }),
      { artifactPath: 'renders/v1.mp4', sourceHash: undefined, duration: 10 },
    ),
    true,
  )
  // sourceHash 不一致或缺失（但当前视频有 sourceHash）→ 未核对，不能当成确认整片
  assert.equal(
    mod.isConfirmedCompositionOnlyManifest(m, { artifactPath: 'renders/v1.mp4', sourceHash: 'hash-v2', duration: 10 }),
    false,
  )
  assert.equal(
    mod.isConfirmedCompositionOnlyManifest(
      makeCompositionManifest({ sourceHash: undefined }),
      { artifactPath: 'renders/v1.mp4', sourceHash: 'hash-v1', duration: 10 },
    ),
    false,
  )
  // artifactPath / 时长 / detail 不匹配
  assert.equal(
    mod.isConfirmedCompositionOnlyManifest(m, { artifactPath: 'renders/other.mp4', sourceHash: 'hash-v1', duration: 10 }),
    false,
  )
  assert.equal(
    mod.isConfirmedCompositionOnlyManifest(m, { artifactPath: 'renders/v1.mp4', sourceHash: 'hash-v1', duration: 12 }),
    false,
  )
  for (const detail of ['limited', 'unavailable', 'sequences', undefined]) {
    assert.equal(
      mod.isConfirmedCompositionOnlyManifest(
        makeCompositionManifest({ detail }),
        { artifactPath: 'renders/v1.mp4', sourceHash: 'hash-v1', duration: 10 },
      ),
      false,
    )
  }
})

test('resolveTimelineTrackDisplay：detail=composition 确认整片时隐藏重复 Main 轨，其他未核对保留真实参考与提示', () => {
  const compManifest = makeCompositionManifest()
  const confirmed = mod.resolveTimelineTrackDisplay({
    liveActive: false,
    liveTracks: [],
    liveLayersPending: false,
    manifestStatus: 'ready',
    sequenceManifest: compManifest,
    timelineManifest: null,
    referenceTimeline: compManifest,
    fallbackTracks: [],
    media: { artifactPath: 'renders/v1.mp4', sourceHash: 'hash-v1', duration: 10 },
  })
  assert.deepEqual(confirmed, { tracks: [], verified: false, compositionOnly: true })

  // sourceHash 不匹配的 detail=composition：保留未核对参考态，不误报「无独立轨道」
  const hashMismatch = mod.resolveTimelineTrackDisplay({
    liveActive: false,
    liveTracks: [],
    liveLayersPending: false,
    manifestStatus: 'ready',
    sequenceManifest: compManifest,
    timelineManifest: null,
    referenceTimeline: compManifest,
    fallbackTracks: [],
    media: { artifactPath: 'renders/v1.mp4', sourceHash: 'hash-v2', duration: 10 },
  })
  assert.equal(hashMismatch.compositionOnly, false)
  assert.equal(hashMismatch.verified, false)
  assert.equal(hashMismatch.tracks.length, 1)

  // detail=limited：保留真实未核对提示
  const limited = makeCompositionManifest({ detail: 'limited' })
  const limitedRes = mod.resolveTimelineTrackDisplay({
    liveActive: false,
    liveTracks: [],
    liveLayersPending: false,
    manifestStatus: 'ready',
    sequenceManifest: limited,
    timelineManifest: null,
    referenceTimeline: limited,
    fallbackTracks: [],
    media: { artifactPath: 'renders/v1.mp4', sourceHash: 'hash-v1', duration: 10 },
  })
  assert.equal(limitedRes.compositionOnly, false)
  assert.equal(limitedRes.verified, false)
  assert.equal(limitedRes.tracks.length, 1)

  // 未核对多轨清单（如 sourceHash 缺失）：保留参考轨与未核对提示
  const unverifiedMulti = makeMultiTrackManifest({ sourceHash: undefined })
  const unverifiedMultiRes = mod.resolveTimelineTrackDisplay({
    liveActive: false,
    liveTracks: [],
    liveLayersPending: false,
    manifestStatus: 'ready',
    sequenceManifest: unverifiedMulti,
    timelineManifest: null,
    referenceTimeline: unverifiedMulti,
    fallbackTracks: [],
    media: { artifactPath: 'renders/v2.mp4', sourceHash: 'hash-v2', duration: 10 },
  })
  assert.equal(unverifiedMultiRes.compositionOnly, false)
  assert.equal(unverifiedMultiRes.verified, false)
  assert.equal(unverifiedMultiRes.tracks.length, 2)

  // 已核对多轨清单：正常展示多轨
  const verifiedMulti = makeMultiTrackManifest()
  const verifiedRes = mod.resolveTimelineTrackDisplay({
    liveActive: false,
    liveTracks: [],
    liveLayersPending: false,
    manifestStatus: 'ready',
    sequenceManifest: verifiedMulti,
    timelineManifest: verifiedMulti,
    referenceTimeline: null,
    fallbackTracks: [],
    media: { artifactPath: 'renders/v2.mp4', sourceHash: 'hash-v2', duration: 10 },
  })
  assert.equal(verifiedRes.compositionOnly, false)
  assert.equal(verifiedRes.verified, true)
  assert.equal(verifiedRes.tracks.length, 2)

  // 实时模式采集中 vs 采集完成无轨道
  const livePending = mod.resolveTimelineTrackDisplay({
    liveActive: true,
    liveTracks: [],
    liveLayersPending: true,
    manifestStatus: 'missing',
    sequenceManifest: null,
    timelineManifest: null,
    referenceTimeline: null,
    fallbackTracks: [],
    media: { artifactPath: null, sourceHash: null, duration: 10 },
  })
  assert.equal(livePending.compositionOnly, false)

  const liveEmptyDone = mod.resolveTimelineTrackDisplay({
    liveActive: true,
    liveTracks: [],
    liveLayersPending: false,
    manifestStatus: 'missing',
    sequenceManifest: null,
    timelineManifest: null,
    referenceTimeline: null,
    fallbackTracks: [],
    media: { artifactPath: null, sourceHash: null, duration: 10 },
  })
  assert.equal(liveEmptyDone.compositionOnly, true)
  assert.deepEqual(liveEmptyDone.tracks, [])
})

test('evaluateMultitrackSplitAction：仅当前可改工程开放，历史版/非场景/只读模式/目标冲突/忙碌均受保护', () => {
  const base = {
    compositionOnly: true,
    hasProject: true,
    filmProjectReady: true,
    liveActive: false,
    viewedPreviewOrigin: 'scene',
    viewedStanding: 'current',
    projectVersionAuthoritative: true,
    isHistoricalVersion: false,
    previewReady: true,
    previewFailed: false,
    busy: false,
    readOnlyMode: false,
    hasConflictingTarget: false,
    backendDisconnected: false,
  }

  assert.deepEqual(mod.evaluateMultitrackSplitAction(base), { visible: true, allowed: true })

  // 历史版本、未确认基准、非场景产物、无工程源码：直接隐藏入口
  assert.equal(mod.evaluateMultitrackSplitAction({ ...base, isHistoricalVersion: true, viewedStanding: 'historical' }).visible, false)
  assert.equal(mod.evaluateMultitrackSplitAction({ ...base, projectVersionAuthoritative: false }).visible, false)
  assert.equal(mod.evaluateMultitrackSplitAction({ ...base, viewedStanding: 'older_than_known' }).visible, false)
  assert.equal(mod.evaluateMultitrackSplitAction({ ...base, viewedPreviewOrigin: 'workflow' }).visible, false)
  assert.equal(mod.evaluateMultitrackSplitAction({ ...base, viewedPreviewOrigin: 'editor' }).visible, false)
  assert.equal(mod.evaluateMultitrackSplitAction({ ...base, filmProjectReady: false }).visible, false)
  assert.equal(mod.evaluateMultitrackSplitAction({ ...base, compositionOnly: false }).visible, false)

  // 只读讨论模式、局部目标冲突、忙碌、断连：保留可见但禁用并说明真实原因
  const askBlocked = mod.evaluateMultitrackSplitAction({ ...base, readOnlyMode: true })
  assert.equal(askBlocked.visible, true)
  assert.equal(askBlocked.allowed, false)
  assert.match(askBlocked.reason, /只讨论|只读/)

  const targetBlocked = mod.evaluateMultitrackSplitAction({ ...base, hasConflictingTarget: true })
  assert.equal(targetBlocked.visible, true)
  assert.equal(targetBlocked.allowed, false)
  assert.match(targetBlocked.reason, /局部修改目标|清除选区/)

  const busyBlocked = mod.evaluateMultitrackSplitAction({ ...base, busy: true })
  assert.equal(busyBlocked.visible, true)
  assert.equal(busyBlocked.allowed, false)

  const offlineBlocked = mod.evaluateMultitrackSplitAction({ ...base, backendDisconnected: true })
  assert.equal(offlineBlocked.visible, true)
  assert.equal(offlineBlocked.allowed, false)
})

test('planMultitrackPrefill：预填保留画面与时序、不清空已有输入、幂等去重、受保护态不写入', () => {
  assert.match(mod.MULTITRACK_SPLIT_PROMPT, /多轨/)
  assert.match(mod.MULTITRACK_SPLIT_PROMPT, /时序/)

  const okState = { visible: true, allowed: true }
  const filled = mod.planMultitrackPrefill({ state: okState, currentDraftText: '   ' })
  assert.equal(filled.ok, true)
  assert.equal(filled.mode, 'filled')
  assert.equal(filled.nextText, mod.MULTITRACK_SPLIT_PROMPT)

  // 已有用户输入时完整保留并换行追加，绝不清空
  const appended = mod.planMultitrackPrefill({ state: okState, currentDraftText: '片尾标题再柔和一点' })
  assert.equal(appended.ok, true)
  assert.equal(appended.mode, 'appended')
  assert.equal(appended.nextText, `片尾标题再柔和一点\n${mod.MULTITRACK_SPLIT_PROMPT}`)

  // 已包含同一要求时不重复追加
  const dedup = mod.planMultitrackPrefill({ state: okState, currentDraftText: appended.nextText })
  assert.equal(dedup.ok, true)
  assert.equal(dedup.mode, 'already_present')
  assert.equal(dedup.nextText, appended.nextText)

  // 历史版/只读/目标冲突：拒绝改写草稿
  const blocked = mod.planMultitrackPrefill({
    state: { visible: true, allowed: false, reason: '当前已选定局部修改目标，请先清除选区或目标后再拆为多轨' },
    currentDraftText: '用户正在写的意见',
  })
  assert.deepEqual(blocked, { ok: false, reason: '当前已选定局部修改目标，请先清除选区或目标后再拆为多轨' })
})

test('preferredClipForTrack：多轨点击轨头优先选中当前播放头片段，否则选首段', () => {
  const track = {
    id: 'text-1',
    name: '主标题文字',
    clips: [
      { id: 'a', name: '开场标题', kind: 'text', start: 0.5, duration: 2 },
      { id: 'b', name: '卖点标题', kind: 'text', start: 4, duration: 3 },
    ],
  }
  assert.equal(mod.preferredClipForTrack(track, 5)?.id, 'b')
  assert.equal(mod.preferredClipForTrack(track, 0.5)?.id, 'a')
  assert.equal(mod.preferredClipForTrack(track, 3)?.id, 'a')
  assert.equal(mod.preferredClipForTrack({ id: 'empty', name: '空轨', clips: [] }, 1), null)
})

test('原轨头允许未锁定且非空轨道生成待确认修改，锁定或空轨不生成', () => {
  const source = { origin: 'film', version: 3, sourceHash: 'hash-v3' }
  const track = { id: 'title', name: '标题', clips: [{ id: 'sub', name: '副标题', start: 1, duration: 2 }] }
  const request = mod.planTrackAction('toggle-visibility', track, source)
  assert.equal(request.label, '隐藏轨道')
  assert.deepEqual(request.span, { start: 1, end: 3 })
  assert.deepEqual(request.selection, {
    sourceHash: 'hash-v3', version: 3,
    clip: { origin: 'film', trackId: 'title', trackName: '标题', clipId: 'sub', clipName: '副标题' },
  })
  for (const row of [{ ...track, locked: true }, { ...track, clips: [] }]) {
    assert.equal(mod.planTrackAction('toggle-visibility', row, source), null)
  }
  assert.equal(mod.planTrackAction('toggle-muted', { ...track, muted: true }, source).label, '取消静音')
})

test('沿用原版轨道双栏和确认条，拆为多轨只放在原更多菜单', () => {
  const timeline = read('src/features/workbench/components/WorkbenchTimeline.tsx')
  const head = read('src/features/workbench/components/timeline/TimelineHead.tsx')
  const rows = read('src/features/workbench/components/timeline/TimelineRows.tsx')
  const monitor = read('src/features/workbench/components/stage/WorkbenchMonitor.tsx')
  const toolbar = read('src/features/workbench/styles/workbench-timeline/toolbar.css')
  assert.match(toolbar, /--wb-tl-gutter: clamp\(164px, 16.5cqi, 184px\)/)
  assert.doesNotMatch(monitor, /data-solo|soloTimeline/)
  assert.match(monitor, /className="fw-tl-split" hidden=\{!showTimeline\}/)
  assert.doesNotMatch(timeline + rows + head + toolbar, /wb-tl-(solo-|focus-track|head-btn|split-btn)/)
  assert.match(head, /wb-tl-more-pop[\s\S]*?disabled=\{!multitrackSplit.allowed\}[\s\S]*?拆为多轨/)
  const annotation = read('src/features/workbench/components/timeline/TimelineAnnotation.tsx')
  const elements = read('src/features/workbench/components/timeline/SpanElements.tsx')
  assert.match(annotation, /wb-tl-focus-name/)
  assert.doesNotMatch(head + elements, /引用给 AI|让 AI 改这一段|onSpanAsk|onAsk\(/)
  assert.match(timeline, /timelineTarget && !dragging && !unavailable/)
  assert.match(annotation, /AnnotationEditor[\s\S]*?AI 修改/)
  assert.doesNotMatch(timeline + annotation, /onSpanCommit|submitRealModify|submitCreation/)
  assert.match(monitor, /selectTimeRange\(span,[\s\S]*?if \(!ok\) return false[\s\S]*?onTimelineNote\(text, false, sendNow\)/)
  assert.match(head, /trackCount > 0 && !tracksVerified[\s\S]*?trackStatus \|\|[\s\S]*?轨道未核对/)
  assert.match(rows, /wb-tl-group-label[\s\S]*?<TrackPick track=\{firstTrack\}[\s\S]*?wb-tl-track-fold/)
  assert.match(rows, /wb-tl-lane-label[\s\S]*?<TrackPick track=\{track\}/)
  assert.match(timeline, /wb-tl-film-gutter[\s\S]*?<TrackPick track=\{filmMainSeq\}/)
  assert.match(timeline, /wb-tl-pending[\s\S]*?onPendingAccept/)
  assert.match(monitor, /submitRealModify\(pending.brief, pending.span, .*pending.selection\)/)

  // 舞台触发拆为多轨只预填并聚焦对话，不调用 submit 自动提交
  const triggerBody = monitor.match(/const handleTriggerMultitrackSplit = \(\) => \{[\s\S]*?\n  \}/)?.[0] ?? ''
  assert.ok(triggerBody.includes('planMultitrackPrefill'))
  assert.ok(triggerBody.includes('draftComposeState.onPrefillDraft'))
  assert.ok(triggerBody.includes('focusFeedback()'))
  assert.doesNotMatch(triggerBody, /\bsubmit\s*\(/)
})
