import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, smooth, store, mb, Markdown, ReasoningBlock, normalizeReasoningMarkdown, WorkLog, TaskList, toolDisplay, h, render

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  smooth = await server.ssrLoadModule('/src/features/chat/hooks/reply/useSmoothStreamText.ts')
  store = await server.ssrLoadModule('/src/features/chat/services/creationTurnsStore.ts')
  mb = await server.ssrLoadModule('/src/features/chat/model/markdownBlocks.ts')
  Markdown = (await server.ssrLoadModule('/src/features/chat/components/MarkdownText.tsx')).MarkdownText
  const reasoningMod = await server.ssrLoadModule('/src/features/chat/components/StreamingReasoningBlock.tsx')
  ReasoningBlock = reasoningMod.StreamingReasoningBlock
  normalizeReasoningMarkdown = (await server.ssrLoadModule('/src/features/chat/model/markdownBlocks.ts')).normalizeReasoningMarkdown
  WorkLog = (await server.ssrLoadModule('/src/features/chat/components/WorkLog.tsx')).WorkLog
  TaskList = (await server.ssrLoadModule('/src/features/chat/components/TaskList.tsx')).TaskList
  toolDisplay = await server.ssrLoadModule('/src/features/chat/components/toolDisplay.tsx')
  h = (await import('react')).createElement
  render = (await import('react-dom/server')).renderToStaticMarkup
})

after(async () => {
  await server?.close()
})

test('nextSmoothCursor 逐段释放多行思考文本并优先在换行或句末对齐', () => {
  const sample = [
    '第一行：先核对音频时长与节拍网格，确认全曲 BPM 与副歌落点。',
    '第二行：再检查上传的 LRC 歌词时间轴，确认每一句歌词能否直接对齐分镜。',
    '第三行：最后梳理深夜都市爱情 MV 的三幕情绪弧线与镜头节奏。',
  ].join('\n')

  const steps = []
  let cursor = 0
  let guard = 0
  while (cursor < sample.length && guard < 120) {
    const next = smooth.nextSmoothCursor(sample, cursor, 'reasoning')
    assert.ok(next > cursor, `cursor 必须严格前进 (${cursor} -> ${next})`)
    steps.push(sample.slice(cursor, next))
    cursor = next
    guard += 1
  }
  assert.equal(cursor, sample.length)
  assert.ok(steps.length >= 4, `多行大块思考应当分多步释放，实际仅 ${steps.length} 步`)
  assert.ok(steps.some((chunk) => chunk.endsWith('\n') || chunk.endsWith('。')), '应尽量吸附到换行或句末边界')
})

test('nextSmoothCursor 绝不把 UTF-16 代理对 emoji 切碎', () => {
  const sample = '🎬🎵🌃✨🎬🎵🌃✨🎬🎵🌃✨🎬🎵🌃✨🎬🎵🌃✨🎬🎵🌃✨'
  let cursor = 0
  let guard = 0
  while (cursor < sample.length && guard < 80) {
    const next = smooth.nextSmoothCursor(sample, cursor, 'prose')
    const chunk = sample.slice(cursor, next)
    assert.equal(chunk.includes('\uFFFD'), false)
    // 检查 chunk 首尾没有孤立代理码元
    const first = chunk.charCodeAt(0)
    const last = chunk.charCodeAt(chunk.length - 1)
    assert.ok(!(first >= 0xdc00 && first <= 0xdfff), '切片开头不能出现孤立低代理')
    assert.ok(!(last >= 0xd800 && last <= 0xdbff), '切片末尾不能出现孤立高代理')
    cursor = next
    guard += 1
  }
  assert.equal(cursor, sample.length)
})

test('applyProgressStreamEvent 按 SSE 增量事件拼接思考段、工具调用与正文', () => {
  // 空 snapshot 不产生空壳卡片，直到首个有效活动或增量到达
  let state = store.applyProgressStreamEvent(undefined, {
    type: 'snapshot',
    snapshot: {
      requestId: 'req-1',
      text: '',
      toolCalls: [],
      reasoningSegments: [],
      activeActivity: null,
    },
  })
  assert.equal(state, null)

  // 有活跃状态的 snapshot 会直接初始化进度
  state = store.applyProgressStreamEvent(undefined, {
    type: 'snapshot',
    snapshot: {
      requestId: 'req-1',
      text: '',
      toolCalls: [],
      reasoningSegments: [],
      activeActivity: 'thinking',
    },
  })
  assert.equal(state?.requestId, 'req-1')

  state = store.applyProgressStreamEvent(state, {
    type: 'thinking',
    requestId: 'req-1',
    delta: '先检查音频文件，',
    order: 0,
    textOffset: 0,
  })
  state = store.applyProgressStreamEvent(state, {
    type: 'thinking',
    requestId: 'req-1',
    delta: '再对齐歌词时间轴。\n',
    order: 0,
    textOffset: 0,
  })
  assert.equal(state?.activeActivity, 'thinking')
  assert.equal(state?.reasoningSegments.length, 1)
  assert.equal(state?.reasoningSegments[0].text, '先检查音频文件，再对齐歌词时间轴。\n')

  state = store.applyProgressStreamEvent(state, {
    type: 'tool_call',
    requestId: 'req-1',
    toolCall: { callId: 'c1', name: 'bash', arguments: '{"command":"ls"}', done: false, isError: false, textOffset: 0, order: 1 },
  })
  // 同一 callId 重复到达不产生重复项
  state = store.applyProgressStreamEvent(state, {
    type: 'tool_call',
    requestId: 'req-1',
    toolCall: { callId: 'c1', name: 'bash', arguments: '{"command":"ls"}', done: false, isError: false, textOffset: 0, order: 1 },
  })
  assert.equal(state?.toolCalls.length, 1)
  assert.equal(state?.activeActivity, 'tool')
  assert.equal(state?.activeToolName, 'bash')

  state = store.applyProgressStreamEvent(state, {
    type: 'tool_result',
    requestId: 'req-1',
    callId: 'c1',
    isError: false,
    activeActivity: null,
  })
  assert.equal(state?.toolCalls[0].done, true)
  assert.equal(state?.toolCalls[0].isError, false)

  state = store.applyProgressStreamEvent(state, {
    type: 'diagnostic',
    requestId: 'req-1',
    diagnosticKind: 'retry',
    diagnosticDetail: 'stream disconnected - retrying (1/5)',
  })
  assert.equal(state?.activeActivity, 'diagnostic')
  assert.equal(state?.activeDiagnosticKind, 'retry')
  assert.equal(state?.activeDiagnosticDetail, 'stream disconnected - retrying (1/5)')
  assert.equal(state?.diagnostics?.length, 1)

  state = store.applyProgressStreamEvent(state, {
    type: 'text',
    requestId: 'req-1',
    delta: '已确认歌曲信息。',
  })
  assert.equal(state?.text, '已确认歌曲信息。')
  assert.equal(state?.activeActivity, 'text')
  assert.equal(state?.activeDiagnosticDetail, null)
  assert.equal(state?.diagnostics?.length, 1)

  state = store.applyProgressStreamEvent(state, { type: 'done', requestId: 'req-1' })
  assert.equal(state?.activeActivity, null)
})

test('MarkdownText 保留首行零包裹、后续行拆 .md-line，且 question-form 不再拖垮整篇切块', () => {
  const withForm = '第一段说明\n\n<question-form>{"questions":[]}</question-form>\n'
  const blocks = mb.splitMarkdownBlocks(withForm)
  assert.ok(Array.isArray(blocks) && blocks.length === 2, '含 HTML/自定义标签时仍应正常按块切分')

  const multiLineHtml = render(h(Markdown, { text: '第一行内容\n第二行内容\n第三行内容', streaming: true }))
  assert.equal((multiLineHtml.match(/class="md-line"/g) ?? []).length, 2)

  const singleLineHtml = render(h(Markdown, { text: '单行段落不包额外节点', streaming: true }))
  assert.doesNotMatch(singleLineHtml, /md-line/)

  // 项目内相对路径图片自动重写到受控预览端点，并拒绝目录穿越
  const imgHtml = render(h(Markdown, {
    text: '![整首分镜草图总览](storyboard-preview.jpg)\n\n![越界](../secret.png)',
    projectId: 'proj-1',
  }))
  assert.match(imgHtml, /\/projects\/proj-1\/preview-image\?path=storyboard-preview\.jpg/)
  assert.match(imgHtml, /class="md-inline-img"/)
  assert.doesNotMatch(imgHtml, /secret\.png/)
})

test('StreamingReasoningBlock 区分运行中扫光展开与历史折叠摘要', () => {
  const liveHtml = render(h(ReasoningBlock, {
    text: '第一步：核对音频与歌词。\n第二步：确认镜头节奏。',
    live: true,
    active: true,
  }))
  assert.match(liveHtml, /data-streaming="true"/)
  assert.match(liveHtml, /rb-title--live/)
  assert.match(liveHtml, /正在思考/)
  assert.match(liveHtml, /rb-viewport/)
  // 首帧应先放出第一行而不是一次砸出全部两行
  assert.match(liveHtml, /第一步：核对音频与歌词。/)
  assert.doesNotMatch(liveHtml, /第二步：确认镜头节奏。/)

  const settledOpenHtml = render(h(ReasoningBlock, {
    text: '第一步：核对音频与歌词。\n第二步：确认镜头节奏。',
    live: false,
    active: false,
    defaultOpen: true,
  }))
  assert.match(settledOpenHtml, /思考过程/)
  assert.match(settledOpenHtml, /md-line/)
  assert.match(settledOpenHtml, /第二步：确认镜头节奏。/)

  const collapsedHtml = render(h(ReasoningBlock, {
    text: '第一步：核对音频与歌词。\n第二步：确认镜头节奏。',
    live: false,
    active: false,
    defaultOpen: false,
  }))
  assert.match(collapsedHtml, /思考过程/)
  assert.match(collapsedHtml, /rb-preview/)
  assert.doesNotMatch(collapsedHtml, /rb-viewport/)

  // 连续两段加粗摘要粘连的 `****` 自动拆成两段独立加粗，不再裸露星号
  const merged = '**Checking audio metadata****Checking audio environment**'
  assert.equal(
    normalizeReasoningMarkdown(merged),
    '**Checking audio metadata**\n\n**Checking audio environment**',
  )
  const fixedHtml = render(h(ReasoningBlock, {
    text: merged,
    live: false,
    active: false,
    defaultOpen: true,
  }))
  assert.doesNotMatch(fixedHtml, /\*\*\*\*/)
})

test('WorkLog 与思考过程对齐折叠引导线结构，补齐 commandExecution 终端图标并剥离 bash -lc 外壳', () => {
  const calls = [
    {
      callId: 'c1',
      name: 'commandExecution',
      arguments: JSON.stringify({ command: "bash -lc 'pwd; ls -la; cat SKILL.md'" }),
      done: true,
    },
    {
      callId: 'c2',
      name: 'fileChange',
      arguments: JSON.stringify({ path: '.fengmotion/skills/music-mv/SKILL.md' }),
      done: false,
    },
  ]

  const liveHtml = render(h(WorkLog, { calls, running: true }))
  assert.match(liveHtml, /class="wl-root"/)
  assert.match(liveHtml, /wl-head/)
  assert.match(liveHtml, /wl-title--live/)
  assert.match(liveHtml, /正在执行/)
  assert.match(liveHtml, /wl-body-wrap/)
  assert.match(liveHtml, /pwd; ls -la; cat SKILL\.md/)
  assert.doesNotMatch(liveHtml, /bash -lc/)
  // commandExecution 与 fileChange 均命中专用图标，不再退回兜底空心圆点 r="3.2"
  assert.doesNotMatch(liveHtml, /r="3\.2"/)

  const collapsedHtml = render(h(WorkLog, {
    calls: [calls[0]],
    running: false,
    defaultOpen: false,
  }))
  assert.match(collapsedHtml, /执行过程/)
  assert.match(collapsedHtml, /wl-preview/)
  assert.doesNotMatch(collapsedHtml, /wl-body-wrap/)
})

test('TaskList 树状模式：保留主干弯钩连接线与文件胶囊，剥离 bash -lc 并命中专用图标', () => {
  const calls = [
    {
      callId: 't1',
      name: 'commandExecution',
      arguments: JSON.stringify({ command: "bash -lc 'pwd; ls -la; cat SKILL.md'" }),
      done: true,
    },
    {
      callId: 't2',
      name: 'commandExecution',
      arguments: JSON.stringify({ cmd: 'bash -lc "cat prompt.original.md decisions.md"' }),
      done: false,
    },
  ]
  const tasks = toolDisplay.toolCallsToTasks(calls, true)
  const treeHtml = render(h(TaskList, {
    tasks,
    revealed: toolDisplay.toolCallsRevealed(calls),
    run: false,
    working: false,
    live: false,
  }))
  assert.match(treeHtml, /class="tl-root"/)
  assert.match(treeHtml, /tl-connector/)
  assert.match(treeHtml, /M0\.5 0 V8 Q0\.5 14 6\.5 14 H11\.5/)
  assert.match(treeHtml, /pwd; ls -la; cat SKILL\.md/)
  assert.match(treeHtml, /SKILL\.md/)
  assert.doesNotMatch(treeHtml, /bash -lc/)
  assert.doesNotMatch(treeHtml, /r="3\.2"/)
})

test('短增量一次显示，大块均匀追赶，不切开组合音标、肤色和家庭表情', () => {
  assert.equal(smooth.nextSmoothCursor('你好', 0), 2)
  const sample = '🎬开场👩🏽‍🎨e\u0301👨‍👩‍👧‍👦'.repeat(26)
  const valid = new Set([...new Intl.Segmenter().segment(sample)].map(g => g.index + g.segment.length))
  let cursor = 0
  let ticks = 0
  const floor = Math.ceil(sample.length / 9)
  while (cursor < sample.length) {
    const next = smooth.nextSmoothCursor(sample, cursor, 'text', floor)
    assert.ok(next > cursor && valid.has(next))
    cursor = next
    ticks++
  }
  assert.ok(ticks > 1 && ticks <= 9)
})
