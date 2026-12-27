/**
 * 工作台时间线专项回归测试：
 * - 对数缩放滑块与锚点保位计算
 * - 缩略帧分档采样数量
 * - 随三套主题（light / tactile / dark）自适应，不再锁死深黑
 * - 左轨头 + 右轨道槽双栏对齐（标尺 / 片带 / 播放头覆层 / 悬停预览 / 平移条）
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

let server
let display

before(async () => {
  server = await createServer({
    root,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  display = await server.ssrLoadModule('/src/features/workbench/components/timeline/timelineDisplay.ts')
})

after(async () => {
  await server?.close()
})

test('zoomToSlider / sliderToZoom：对数行程在低倍率区平滑展开且可逆', () => {
  assert.equal(display.zoomToSlider(1, 100), 0)
  assert.equal(display.zoomToSlider(100, 100), 1)
  assert.ok(Math.abs(display.zoomToSlider(10, 100) - 0.5) < 1e-9)

  assert.equal(display.sliderToZoom(0, 100), 1)
  assert.ok(Math.abs(display.sliderToZoom(0.5, 100) - 10) < 1e-9)
  assert.equal(display.sliderToZoom(1, 100), 100)

  // 低倍率（如 2×）在 maxZoom=64 时应占 1/6 行程，而不是线性下的 1.6%
  assert.ok(Math.abs(display.zoomToSlider(2, 64) - 1 / 6) < 1e-9)

  // 边界与异常输入
  assert.equal(display.zoomToSlider(5, 1), 0)
  assert.equal(display.sliderToZoom(0.5, 1), 1)
  assert.equal(display.zoomToSlider(Number.NaN, 10), 0)
  assert.equal(display.sliderToZoom(Number.NaN, 10), 1)
})

test('anchoredViewStart：缩放时保持锚点（播放头或光标）在屏幕相对位置不变', () => {
  // 30s 视频，在 6s 处位于视野 20% 处，放大到 10s 视野后 6s 仍落在 20%（即 viewStart = 4s）
  assert.equal(display.anchoredViewStart(10, 30, { time: 6, ratio: 0.2 }), 4)
  // 靠近起点被夹到 0
  assert.equal(display.anchoredViewStart(10, 30, { time: 1, ratio: 0.5 }), 0)
  // 靠近终点被夹到 limit - nextWidth
  assert.equal(display.anchoredViewStart(10, 30, { time: 29, ratio: 0.5 }), 20)
  assert.equal(display.anchoredViewStart(0, 30, { time: 5, ratio: 0.5 }), 0)
})

test('聚焦保留片段两侧的画面，边界与最大倍率限制不会越出整片', () => {
  const focus = (start, duration) => display.focusWindow({ start, duration }, 10, 8, 30)
  assert.equal(focus(0, 10), null)
  assert.equal(focus(0, 0), null)
  assert.deepEqual(focus(0, 0.1), { start: 0, zoom: 8 })
  assert.deepEqual(focus(9.9, 0.1), { start: 8.75, zoom: 8 })
  const center = focus(4, 2)
  assert.equal(center.start + 5 / center.zoom, 5)
  assert.ok(center.start < 4 && center.start + 10 / center.zoom > 6)
})

test('filmstripSampleCount：按槽宽分档偶数量化，避免像素微变反复重绘', () => {
  assert.equal(display.filmstripSampleCount(0), 10)
  assert.equal(display.filmstripSampleCount(320), 6)
  assert.equal(display.filmstripSampleCount(720), 8)
  assert.equal(display.filmstripSampleCount(900), 10)
  assert.equal(display.filmstripSampleCount(2000), 16)
})

test('样式主题契约：浅色与纸本时间线不再强制深黑，去除旧触感硬阴影', () => {
  const toolbar = read('src/features/workbench/styles/workbench-timeline/toolbar.css')
  const groups = read('src/features/workbench/styles/workbench-timeline/groups.css')

  assert.doesNotMatch(toolbar, /\.fw-monitor\s+\.fw-tl-slot[\s\S]*?color-scheme:\s*dark/)
  assert.doesNotMatch(toolbar, /--panel:\s*var\(--fw-deck\)/)
  assert.doesNotMatch(toolbar, /--stage-bg:\s*var\(--fw-ink\)/)
  assert.doesNotMatch(toolbar, /box-shadow:\s*0\s+2px\s+0\s+var\(--line2\)/)
  assert.doesNotMatch(groups, /选中整条变信号黄/)
})

test('双栏对齐契约：标尺、片带、轨道覆层、悬停预览与平移条共享 --wb-tl-gutter', () => {
  const rulerCss = read('src/features/workbench/styles/workbench-timeline/grid-ruler.css')
  const filmCss = read('src/features/workbench/styles/workbench-timeline/filmstrip-tracks.css')
  const groupsCss = read('src/features/workbench/styles/workbench-timeline/groups.css')
  const navCss = read('src/features/workbench/styles/workbench-timeline/navigator.css')
  const hoverTsx = read('src/features/workbench/components/timeline/HoverFrame.tsx')
  const rulerTsx = read('src/features/workbench/components/timeline/TimelineRuler.tsx')

  assert.match(rulerCss, /\.wb-tl-ruler-row[\s\S]*?grid-template-columns:\s*var\(--wb-tl-gutter\)\s+minmax\(0,\s*1fr\)/)
  assert.match(rulerCss, /\.wb-tl-rows-overlay[\s\S]*?left:\s*var\(--wb-tl-gutter\)/)
  assert.match(filmCss, /\.wb-tl-ruler-film[\s\S]*?grid-template-columns:\s*var\(--wb-tl-gutter\)\s+minmax\(0,\s*1fr\)/)
  assert.match(groupsCss, /\.wb-tl-group-head-row,\s*\n\.wb-tl-lane-row[\s\S]*?grid-template-columns:\s*var\(--wb-tl-gutter\)\s+minmax\(0,\s*1fr\)/)
  assert.match(navCss, /\.wb-tl-pan[\s\S]*?margin:\s*4px\s+0\s+0\s+var\(--wb-tl-gutter\)/)
  assert.match(hoverTsx, /--wb-tl-gutter/)
  assert.match(rulerTsx, /onDoubleClick=[\s\S]*?onResetZoom/)
  assert.match(rulerTsx, /wb-tl-ruler-io/)
  assert.match(rulerTsx, /wb-tl-playhead-flag/)
})

test('对话标记只取同项目同场景版本的引用和最近已结束回复的有效区间', async () => {
  const { reviewCues } = await server.ssrLoadModule('/src/features/workbench/model/reviewCues.ts')
  const ref = (timeSeconds, source = {}) => ({ kind: 'preview', timeSeconds, source: { origin: 'scene', projectId: 'p', revision: 2, ...source } })
  const messages = [
    { id: 'u1', role: 'user', text: '第一条', references: [ref(1), ref(2, { revision: 1 }), ref(3, { projectId: 'q' }), ref(5, { origin: 'editor' }), ref(20)] },
    { id: 'a1', role: 'ai', text: '00:06–00:07' },
    { id: 'u2', role: 'user', text: '第二条' },
    { id: 'a2', role: 'ai', text: '讨论 00:04–00:08' },
  ]
  const cues = () => reviewCues(messages, 'p', 2, 10).map(c => [c.time, c.round, c.messageId])
  assert.deepEqual(cues(), [[1, 1, 'u1'], [4, 2, 'u2'], [8, 2, 'u2']])
  messages[2].references = [ref(3, { revision: 1 })]
  assert.deepEqual(cues(), [[1, 1, 'u1']])
  messages[2].references = []
  messages[3].streaming = true
  assert.deepEqual(cues(), [[1, 1, 'u1']])
  assert.deepEqual(reviewCues(messages, 'p', 2, 0), [])
})

test('片带意见标记按真实区间裁剪，不为播放头移动锚点，重叠显示最新回合', async () => {
  const { visibleCues } = await server.ssrLoadModule('/src/features/workbench/model/reviewCues.ts')
  const cues = [{ time: 2, end: 4.5, round: 2 }, { time: 4.5, boundary: true, round: 2 }, { time: 3, round: 1 }]
  const view = (width, pct) => visibleCues(cues, width, pct).map(c => [c.time, c.left, c.width])
  assert.deepEqual(view(520, t => t * 10), [[2, 104, 130]])
  assert.deepEqual(view(120, t => (t - 3) * 50), [[2, 0, 90]])
  assert.deepEqual(view(200, t => (t - 4.5) * 50), [])
  assert.deepEqual(view(20, t => t * 10), [])
  assert.equal(visibleCues([{time: 10, round: 1}], 400, t => t * 10)[0].left, 376)
})

test('意见按区间相交归属，跨区可回看，边界、越界区间不产生额外回复', async () => {
  const { reviewCues, commentsInView } = await server.ssrLoadModule('/src/features/workbench/model/reviewCues.ts')
  const source = { origin: 'scene', projectId: 'p', revision: 1 }
  const references = [[1, 4], [5, 12], [7, 6], [8, undefined]].map(([timeSeconds, endTimeSeconds]) => ({ kind: 'preview', source, timeSeconds, endTimeSeconds }))
  const cues = reviewCues([{ id: 'q', role: 'user', text: '这一段切换', references }], 'p', 1, 10)
  assert.deepEqual(cues.map(c => c.time), [1, 4, 8])
  assert.deepEqual(commentsInView(cues, 0, 2).map(c => c.time), [1])
  assert.deepEqual(commentsInView(cues, 2, 4).map(c => c.time), [1])
  assert.deepEqual(commentsInView(cues, 4, 8), [])
  assert.deepEqual(commentsInView(cues, 8, 10).map(c => c.time), [8])
})


test('片带按可见区间取帧，放大、平移时预取整格且不越过片头片尾', () => {
  const sample = display.filmstripWindow
  assert.deepEqual(sample(0, 80, 80, 8), { start: 0, end: 80, count: 8 })
  assert.deepEqual(sample(12, 20, 80, 8), { start: 11, end: 21, count: 10 })
  assert.deepEqual(sample(0.2, 2.2, 80, 8), { start: 0.2, end: 2.45, count: 9 })
  assert.deepEqual(sample(72, 80, 80, 8), { start: 71, end: 80, count: 9 })
})

test('片带在当前工程的切点处分格，局部缩放只取视窗内的画面', () => {
  const sequence = { clips: [0, 1.5, 3.75, 4, 8].map(start => ({ start })) }
  const cells = display.filmstripCells(2, 7, 6, sequence)
  let left = 2
  for (const { at, weight } of cells) {
    assert.ok(weight > 0)
    assert.ok(Math.abs(at - (left + weight / 2)) < 1e-8)
    for (const cut of [3.75, 4]) assert.ok(left >= cut || left + weight <= cut)
    left += weight
  }
  assert.equal(left, 7)
  assert.ok(cells.some(({ at }) => at === 3.875))
})

test('密集切点限制解码量，无主序列时均匀取帧，无效区间不取帧', () => {
  for (const count of [11, 12, 250]) {
    const clips = Array.from({ length: count }, (_, i) => ({ start: (i + 1) / 100 }))
    const cells = display.filmstripCells(0, 30, 6, { clips })
    assert.ok(cells.length <= 12)
    assert.ok(Math.abs(cells.reduce((sum, c) => sum + c.weight, 0) - 30) < 1e-8)
  }
  assert.deepEqual(display.filmstripCells(1, 5, 2), [{ at: 2, weight: 2 }, { at: 4, weight: 2 }])
  assert.deepEqual(display.filmstripCells(2, 2, 6), [])
  assert.deepEqual(display.filmstripCells(0, 10, 0), [])
})

test('此刻片段按轨道身份保留重名内容，切点右开，片尾取末帧，排除隐藏内容和空隙', async () => {
  const { clipsAtPlayhead } = await server.ssrLoadModule('/src/features/workbench/model/timelineGroups.ts')
  const first = { id: 'a', name: '标题', start: 0, duration: 1, kind: 'text', src: 'Title' }
  const second = { ...first, id: 'b', start: 1, duration: 1 }
  const tracks = [
    { id: 'one', name: '标题', clips: [first, second] },
    { id: 'two', name: '标题', clips: [second] },
    { id: 'three', name: '隐藏轨', hidden: true, clips: [first] },
    { id: 'four', name: '隐藏片段', clips: [{ ...first, hidden: true }] },
  ]
  const at = (seconds, limit = 2) => clipsAtPlayhead(tracks, seconds, limit)
    .map(({ track, clip }) => [track.id, clip.id])
  assert.deepEqual(at(0), [['one', 'a']])
  assert.deepEqual(at(1), [['one', 'b'], ['two', 'b']])
  assert.deepEqual(at(2), at(1))
  assert.deepEqual(at(2, 3), [])
  assert.deepEqual(at(2.4, 3), [])
  assert.deepEqual(at(NaN), [])
  assert.deepEqual(at(0, 0), [])
})

test('逐帧定位对齐帧边界，非整帧向指定方向前进，片尾停在真实末帧', () => {
  assert.equal(display.adjacentFrame(1.26, -1, 12, 4), 15 / 12)
  assert.equal(display.adjacentFrame(1.26, 1, 12, 4), 16 / 12)
  assert.equal(display.adjacentFrame(1.25, -1, 12, 4), 14 / 12)
  assert.equal(display.adjacentFrame(4, -1, 12, 4), 47 / 12)
  assert.equal(display.adjacentFrame(4, 1, 12, 4), 4)
  assert.equal(display.adjacentFrame(47 / 12, 1, 12, 4), 47 / 12)
  assert.equal(display.adjacentFrame(0, -1, 12, 4), 0)
  assert.equal(display.frameTag(4, 12, 4), '47 帧')
})

test('标尺补充帧号，未知帧率显示时码，标签按实际像素宽度避开两端', () => {
  assert.equal(display.playheadLabel(1.25, 12, 4, 31.25, 800).label, '15 帧')
  assert.equal(display.playheadLabel(1.25, undefined, 4, 31.25, 800).label, '00:01.25')
  assert.equal(display.playheadLabel(4, 12, 4, 100, 300).label, '47 帧')
  for (const width of [190, 300, 970]) {
    for (const pct of [0, 7, 51, 92, 100]) {
      const flag = display.playheadLabel(7200 * pct / 100, 30, 7200, pct, width)
      assert.ok(flag.left >= 0 && flag.right <= width)
      assert.ok(flag.left <= width * pct / 100 && flag.right >= width * pct / 100)
    }
  }
  assert.equal(display.playheadLabel(504, 30, 7200, 7, 190).edge, 'start')
  assert.equal(display.playheadLabel(504, 30, 7200, 7, 970).edge, 'mid')
})

test('时间段输入复用定位格式，严格区分越界、无效与反选，精确到毫秒', async () => {
  const { parseTimelineRange } = await server.ssrLoadModule('/src/features/workbench/model/timeRange.ts')
  assert.deepEqual(parseTimelineRange('1：01.125', '64', 64).span, { start: 61.125, end: 64 })
  for (const [start, end] of [['', '1'], ['-1', '2'], ['0:65', '75'], ['4', '4'], ['1', '4.01'], ['2', '1'], ['1', '1.0001']]) {
    assert.ok(parseTimelineRange(start, end, 4).problem)
    assert.equal(parseTimelineRange(start, end, 4).span, null)
  }
  assert.equal(parseTimelineRange('0', '00:04.004', 4.00399).span.end, 4.00399)
})

test('选区读数保留有效毫秒，不把相邻两帧压成同一时刻', async () => {
  const { formatSelectionRange } = await server.ssrLoadModule('/src/shared/lib/time.ts')
  assert.equal(formatSelectionRange(1.25, 2.5), '0:01.25–0:02.5')
  assert.equal(formatSelectionRange(1, 1 + 1 / 30), '0:01.0–0:01.033')
  assert.equal(formatSelectionRange(59.9998, 60.007), '1:00.0–1:00.007')
  assert.equal(formatSelectionRange(600, 602), '10:00.0–10:02.0')
})

test('选区手柄识别已取整到毫秒的帧格，可反复步进至片尾', () => {
  assert.equal(display.adjacentBoundary(1.333, 1, 12, 4), 17 / 12)
  assert.equal(display.adjacentBoundary(1.417, -1, 12, 4), 16 / 12)
  assert.equal(display.adjacentBoundary(47 / 12, 1, 12, 4), 4)
  assert.equal(display.lastFrameOfRange(1, 1.417, 12), 16 / 12)
  assert.equal(display.lastFrameOfRange(1, 1.418, 12), 17 / 12)
})

test('片段定位优先保留当前或明确指定的时刻，跨段跳过淡入首帧且不越过末帧', () => {
  const clip = { start: 2, duration: 3 }
  assert.equal(display.clipPickTime(clip, 0, 30), 2.5)
  assert.equal(display.clipPickTime(clip, 3, 30), 3)
  assert.equal(display.clipPickTime(clip, 5, 30), 2.5)
  assert.equal(display.clipPickTime(clip, 0, 30, 2), 2)
  assert.equal(display.clipPickTime(clip, 3, 30, 5), 149 / 30)
  assert.equal(display.clipPickTime({ start: 2, duration: 1 / 24 }, 0, 24), 2)
  assert.equal(display.clipPickTime({ start: 2, duration: 6 / 24 }, 0, 24), 2 + 2 / 24)
  assert.equal(display.clipPickTime(clip, 0), 2.5)
})

test('时间线按创作类别展示，少量轨道平铺，其余按类别折叠', async () => {
  const { CATEGORY_ORDER, defaultCollapsed, groupTracks, densityBins, prominentClipAt } = await server.ssrLoadModule('/src/features/workbench/model/timelineGroups.ts')
  const order = ['scene', 'text', 'media', 'shape', 'background', 'audio']
  assert.deepEqual(CATEGORY_ORDER, order)
  const clip = (id, start = 0, prominence = 0) => ({ id, name:id, kind:'shape', start, duration:4, src:id, prominence })
  const row = (id, category, item) => ({ id, category, name:id, clips:[item] })
  const groups = groupTracks(order.toReversed().map(cat => row(cat, cat, clip(cat))))
  assert.deepEqual(groups.map(g => g.category), order)
  assert.ok(groups.every(g => !defaultCollapsed(g)))
  const [mixed] = groupTracks([
    row('a', 'shape', clip('chart', 0, 2)), row('b', 'shape', clip('chart', 0, 2)),
    row('c', 'shape', clip('badge', 1)), { ...row('d', 'shape', clip('hidden', 1, 3)), hidden:true },
  ])
  assert.equal(mixed.count, 2)
  assert.equal(defaultCollapsed(mixed), true)
  assert.equal(defaultCollapsed({...mixed, tracks:mixed.tracks.slice(0, 2)}), false)
  assert.deepEqual(densityBins(mixed, 0, 4, 4), [1, 2, 2, 2])
  assert.equal(prominentClipAt(mixed, 2).clip.name, 'chart')
})

test('播放头按时钟跨边界与反向寻帧，逐帧不查询 DOM，释放订阅后停止更新', async () => {
  const { createPlaybackClock } = await server.ssrLoadModule('/src/features/workbench/model/playbackClock.ts')
  const { bindTimelineProgress } = await server.ssrLoadModule('/src/features/workbench/components/timeline/timelineProgress.ts')
  const clock = createPlaybackClock()
  const head = { style: {} }
  const flag = { style: {}, dataset: {} }
  const clips = [0, 1].map(from => ({
    dataset: { liveFrom: String(from), liveTo: String(from + 1) },
    removeAttribute() { this.live = false },
    toggleAttribute(name, on) { assert.equal(name, 'data-live'); this.live = on },
  }))
  let queries = 0
  const host = {
    querySelector(selector) { queries++; return selector === '.wb-tl-playhead-flag' ? flag : null },
    querySelectorAll(selector) {
      queries++
      return selector === '.wb-tl-playhead' ? [head] : selector === '[data-live-from]' ? clips : []
    },
  }
  const stop = bindTimelineProgress(host, clock, 0, 2, 400, 4, 60)
  const initial = queries
  assert.deepEqual(clips.map(clip => clip.live), [true, false])
  for (let frame = 1; frame <= 60; frame++) clock.setTime(frame / 60)
  assert.deepEqual(clips.map(clip => clip.live), [false, true])
  assert.equal(flag.textContent, '60 帧')
  assert.equal(head.style.transform, 'translate3d(200px,0,0)')
  assert.equal(flag.style.transform, head.style.transform)
  clock.setTime(3)
  assert.equal(flag.hidden, true)
  assert.equal(head.hidden, true)
  clock.setTime(0.5)
  assert.deepEqual(clips.map(clip => clip.live), [true, false])
  assert.equal(head.hidden, false)
  assert.equal(queries, initial)
  stop()
  clock.setTime(1.5)
  assert.equal(head.style.transform, 'translate3d(100px,0,0)')
})
