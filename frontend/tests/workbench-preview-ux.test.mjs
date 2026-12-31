import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, MonitorStageEmpty, MonitorTransport, TimelineRows, AiMessageBlock

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ MonitorStageEmpty } = await server.ssrLoadModule('/src/features/workbench/components/MonitorStageEmpty.tsx'))
  ;({ MonitorTransport } = await server.ssrLoadModule('/src/features/workbench/components/stage/MonitorTransport.tsx'))
  ;({ TimelineRows } = await server.ssrLoadModule('/src/features/workbench/components/timeline/TimelineRows.tsx'))
  ;({ AiMessageBlock } = await server.ssrLoadModule('/src/features/chat/components/conversation/AiMessageBlock.tsx'))
})

after(async () => { await server?.close() })

test('A1：WorkbenchMonitor 常驻清爽空态时间线、隐藏运行态左上角状态条、拆开读写锁且仅在有真实主体时跳过首帧', () => {
  const src = readFileSync(new URL('../src/features/workbench/components/stage/WorkbenchMonitor.tsx', import.meta.url), 'utf8')
  assert.match(src, /const hasTimelineMedia = viewedPreview\?\.media === 'video' \|\| Boolean\(tl\?\.meta\)/)
  assert.match(src, /data-empty=\{!hasTimelineMedia \|\| undefined\}/)
  assert.match(src, /wb-tl-empty-slot/)
  assert.match(src, /0 轨/)
  assert.match(src, /wb-tl-empty-ruler/)
  assert.doesNotMatch(src, /画面生成后自动载入多轨时间线与播放控制/)
  assert.match(src, /monitorStatus\.kind !== 'running'/)
  assert.match(src, /disabled=\{tl \? !tl\.meta : !previewReady\}/)
  assert.match(src, /editsDisabled=\{realModifyBusy \|\| realRenderBusy \|\| remoteCreationBusy\}/)
  assert.match(src, /opening\.reason !== 'subject'/)
  const visualSrc = readFileSync(new URL('../src/features/workbench/components/stage/MonitorVisual.tsx', import.meta.url), 'utf8')
  assert.match(visualSrc, /issue && !realRunning/)
  const wbSrc = readFileSync(new URL('../src/features/workbench/Workbench.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(wbSrc, /framing=\{!stageAvailability && !workbenchBusy && !sourceCreationBusy/)
})

test('A2：MonitorStageEmpty 在有 framing 时空态、制作中、实时启动共用 .wb-framing-paper 并锁定规格条', () => {
  const framing = { key: 'p', project: { width: 1920, height: 1080, fps: 30, targetDurationMs: 12000 }, hasSettings: true, showChat: false, onSave: async () => true }
  const stage = { visuals: [], hasRun: false, requestOnly: false, lastRunStatus: 'none' }
  const idleHtml = renderToStaticMarkup(createElement(MonitorStageEmpty, { projectName: '示例', stage, framing }))
  assert.match(idleHtml, /wb-framing-paper/)
  assert.doesNotMatch(idleHtml, /data-busy=/)
  assert.doesNotMatch(idleHtml, /data-locked=/)

  const runningHtml = renderToStaticMarkup(createElement(MonitorStageEmpty, {
    projectName: '示例', stage, framing, realRunning: true,
    progressFrame: null,
    liveActivity: { phase: 'coding', activeActivity: 'tool', activeToolName: 'write', activeToolArgs: 'src/Scene.tsx', latestNarration: '正在写入主场景', toolCount: 2, reasoningCount: 1 },
  }))
  assert.match(runningHtml, /wb-framing-paper/)
  assert.match(runningHtml, /data-busy="running"/)
  assert.match(runningHtml, /data-locked="true"/)
  assert.match(runningHtml, /正在创作首版画面/)
  assert.doesNotMatch(runningHtml, /正在写入主场景|已执行|段思考|已运行/)
  assert.doesNotMatch(runningHtml, /wb-progress-frame|\/qa\.png/)

  const processHtml = renderToStaticMarkup(createElement(MonitorStageEmpty, {
    projectName: '示例', stage, framing, realRunning: true,
    progressFrame: { url: '/qa.png', caption: 'qa' },
  }))
  assert.match(processHtml, /过程预览 · qa/)
  assert.doesNotMatch(processHtml, /正在创作首版画面/)
  const startingHtml = renderToStaticMarkup(createElement(MonitorStageEmpty, { projectName: '示例', stage, framing, liveStarting: true }))
  assert.match(startingHtml, /wb-framing-paper/)
  assert.match(startingHtml, /data-busy="liveStarting"/)
  assert.match(startingHtml, /正在准备实时画面/)
})

test('B：TimelineRows 恢复胶片条且音频片段绝不同时渲染 AudioWaveform 与 SoundRibbon', () => {
  const baseProps = {
    videoUrl: '/api/projects/p1/preview.mp4',
    duration: 10,
    ticks: [0, 5, 10],
    laneWidth: 800,
    isCollapsed: () => false,
    onToggleGroup: () => {},
    fps: 30,
    pct: (t) => (t / 10) * 100,
    pickedId: null,
    pickedSrc: null,
    onClipActivate: () => {},
    onClipZoom: () => {},
    onGroupPick: () => {},
    matches: null,
    focusKey: null,
    changed: undefined,
    onJumpChange: () => {},
    playhead: null,
    header: null,
    span: null,
    spanEnd: 0,
    spanStart: 0,
    trackStatus: undefined,
    unavailable: false,
    viewStart: 0,
    viewEnd: 10,
  }
  const groups = [
    {
      category: 'media',
      label: '画面',
      tracks: [{
        id: 't-media', name: '主画面', category: 'media',
        clips: [{ id: 'c1', name: '开场鲸鱼', kind: 'video', start: 0, duration: 8, src: 'src/Whale.tsx' }],
      }],
    },
    {
      category: 'audio',
      label: '音频',
      tracks: [
        {
          id: 't-audio-wave', name: '配乐', category: 'audio',
          clips: [{ id: 'a1', name: 'bgm.wav', kind: 'audio', start: 0, duration: 10, src: 'public/bgm.wav', audio: { peaks: [0.2, 0.8, 0.5, 0.9], duration: 10 } }],
        },
        {
          id: 't-audio-ribbon', name: '旁白', category: 'audio',
          clips: [{ id: 'a2', name: 'vo.wav', kind: 'audio', start: 0, duration: 10, src: 'public/vo.wav' }],
        },
      ],
    },
  ]
  const html = renderToStaticMarkup(createElement(TimelineRows, { ...baseProps, groups }))
  assert.match(html, /data-film="true"/)
  assert.match(html, /wb-tl-clip-strip/)
  const audioWaveBtn = html.match(/<button[^>]*data-cat="audio"[\s\S]*?<\/button>/)?.[0] ?? ''
  const audioButtons = html.match(/<button[^>]*data-cat="audio"[\s\S]*?<\/button>/g) ?? []
  const waveBtn = audioButtons.find(b => b.includes('bgm.wav')) ?? audioButtons[0] ?? ''
  const ribbonBtn = audioButtons.find(b => b.includes('vo.wav')) ?? audioButtons[1] ?? ''
  assert.ok(audioWaveBtn && audioButtons.length === 2, '应渲染 2 个音频片段按钮')
  assert.match(waveBtn, /wb-tl-source-wave/)
  assert.doesNotMatch(waveBtn, /wb-tl-sound-ribbon/, '有真实 peaks 时不得再叠加 SoundRibbon')
  assert.match(ribbonBtn, /wb-tl-sound-ribbon/)
  assert.doesNotMatch(ribbonBtn, /wb-tl-source-wave/)
})

test('C1：MonitorTransport 始终保留循环与静音按钮槽位，不支持时禁用并给出原因', () => {
  const html = renderToStaticMarkup(createElement(MonitorTransport, {
    immersive: false,
    onToggleImmersive: () => {},
    repeat: false,
    repeatDisabledReason: '实时预览暂不支持循环整片',
    mutedDisabledReason: '实时预览暂不支持静音控制',
    cuts: [],
    playing: false,
    onToggle: () => {},
    currentTime: 0,
    duration: 10,
    fps: 30,
    onSeek: () => {},
  }))
  const repeatBtn = html.match(/<button[^>]*aria-label="循环整片"[^>]*>/)?.[0] ?? ''
  const muteBtn = html.match(/<button[^>]*aria-label="静音"[^>]*>/)?.[0] ?? ''
  assert.ok(repeatBtn, '应渲染循环整片按钮')
  assert.ok(muteBtn, '应渲染静音按钮')
  assert.match(repeatBtn, /\bdisabled=""/)
  assert.match(repeatBtn, /title="实时预览暂不支持循环整片"/)
  assert.match(muteBtn, /\bdisabled=""/)
  assert.match(muteBtn, /title="实时预览暂不支持静音控制"/)
})

test('C2：AiMessageBlock 在 awaiting_info 寒暄回复下不显示「本轮没有改动工程」分隔线', () => {
  const html = renderToStaticMarkup(createElement(AiMessageBlock, {
    m: { id: 'a1', role: 'ai', text: '你好！想做一支什么样的视频？' },
    isLast: true,
    pending: false,
    projectId: 'p1',
    turn: { userMessageId: 'u1', running: false, awaitingInfo: true },
    noChange: { onDismiss: () => {} },
    runVariant: 'compact',
  }))
  assert.doesNotMatch(html, /本轮没有改动工程/)

  const editedNoChangeHtml = renderToStaticMarkup(createElement(AiMessageBlock, {
    m: { id: 'a2', role: 'ai', text: '我先看了工程，暂时没做修改。' },
    isLast: true,
    pending: false,
    projectId: 'p1',
    turn: { userMessageId: 'u2', running: false, awaitingInfo: false },
    noChange: { onDismiss: () => {} },
    runVariant: 'compact',
  }))
  assert.match(editedNoChangeHtml, /本轮没有改动工程/)
})

test('B2：方案 1 打通实时图层分类并还原图一无卡片媒介视觉（去斜线与旧缩略块）', async () => {
  const { liveTracks } = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  const whaleSeqs = [
    { id: 'bg1', parent: null, name: '暮色天空与深海', type: 'sequence', from: 0, duration: 360 },
    { id: 'bg2', parent: null, name: '远方薄雾与天际', type: 'sequence', from: 0, duration: 360 },
    { id: 'sh1', parent: null, name: '鲸鱼跃出与俯冲', type: 'sequence', from: 0, duration: 360 },
    { id: 'sh2', parent: null, name: '入水弧形水花', type: 'sequence', from: 0, duration: 360 },
    { id: 'sh3', parent: null, name: '远海细浪', type: 'sequence', from: 0, duration: 360 },
    { id: 'sh4', parent: null, name: '水下光束与微粒', type: 'sequence', from: 0, duration: 360 },
  ]
  const whaleTracks = liveTracks(whaleSeqs, 30)
  const catByName = Object.fromEntries(whaleTracks.map(t => [t.name, t.category]))
  assert.equal(catByName['暮色天空与深海'], 'background')
  assert.equal(catByName['远方薄雾与天际'], 'background')
  assert.equal(catByName['鲸鱼跃出与俯冲'], 'shape')
  assert.equal(catByName['入水弧形水花'], 'shape')
  assert.equal(catByName['远海细浪'], 'shape')
  assert.equal(catByName['水下光束与微粒'], 'shape')

  const seqTracks = liveTracks([
    { id: 'b', parent: null, name: 'BarChart', type: 'sequence', from: 90, duration: 240 },
    { id: 'a', parent: null, name: 'Hook', type: 'sequence', from: 0, duration: 90 },
  ], 30)
  assert.equal(seqTracks.length, 1)
  assert.equal(seqTracks[0].category, 'scene')

  const html = renderToStaticMarkup(createElement(TimelineRows, {
    videoUrl: '',
    duration: 12,
    ticks: [0, 6, 12],
    laneWidth: 800,
    isCollapsed: () => false,
    onToggleGroup: () => {},
    fps: 30,
    pct: (t) => (t / 12) * 100,
    pickedId: null,
    pickedSrc: null,
    onClipActivate: () => {},
    onClipZoom: () => {},
    onGroupPick: () => {},
    matches: null,
    focusKey: null,
    changed: undefined,
    onJumpChange: () => {},
    playhead: null,
    header: null,
    span: null,
    spanEnd: 0,
    spanStart: 0,
    trackStatus: undefined,
    unavailable: false,
    viewStart: 0,
    viewEnd: 12,
    groups: [{
      category: 'scene',
      label: '场景',
      tracks: [{
        id: 'live:scene:1',
        name: '场景层 1',
        category: 'scene',
        clips: [{ id: 's1', name: 'Hook', kind: 'shape', start: 0, duration: 12, thumbnail: 'data:image/png;base64,AAA' }],
      }],
    }],
  }))
  assert.match(html, /wb-tl-clip-meta[^>]*>12s</)
  assert.doesNotMatch(html, /wb-tl-layer-sample/, '不再混入旧分支方形缩略块')

  const groupsCss = readFileSync(new URL('../src/features/workbench/styles/workbench-timeline/groups.css', import.meta.url), 'utf8')
  const toolbarCss = readFileSync(new URL('../src/features/workbench/styles/workbench-timeline/toolbar.css', import.meta.url), 'utf8')
  assert.doesNotMatch(groupsCss, /repeating-linear-gradient\(-55deg/)
  assert.doesNotMatch(groupsCss, /\.wb-tl-layer-sample/)
  assert.match(groupsCss, /\.wb-tl-group \.wb-tl-lane\s*\{[\s\S]*?background:\s*transparent/)
  assert.match(toolbarCss, /\[data-preview='range'\]:has\(\.wb-tl-ruler-film:not\(\[data-segmented\]\)\)[\s\S]*?--wb-tl-film-h:\s*28px/)
})
