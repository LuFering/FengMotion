/**
 * Stage 2B · Batch 2B-3 单元测试：
 * - 纯函数时间码解析（parseTimecodeSeconds）与行内切分（splitTimecodeSegments）
 * - Markdown 时间码胶囊、RightPanel 空上下文圆环清理与可点击引用筹码契约回归
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const root = fileURLToPath(new URL('..', import.meta.url))
let server
let tc

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  tc = await server.ssrLoadModule('/src/features/chat/model/timecodeTokens.ts')
})

after(async () => {
  await server?.close()
})

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('parseTimecodeSeconds：正确解析 MM:SS / MM:SS.d+ / HH:MM:SS / HH:MM:SS.d+', () => {
  assert.equal(tc.parseTimecodeSeconds('00:00'), 0)
  assert.equal(tc.parseTimecodeSeconds('00:03'), 3)
  assert.equal(tc.parseTimecodeSeconds('0:05.4'), 5.4)
  assert.equal(tc.parseTimecodeSeconds('1:25.5'), 85.5)
  assert.equal(tc.parseTimecodeSeconds('01:12'), 72)
  assert.equal(tc.parseTimecodeSeconds('01:02:03'), 3723)
  assert.equal(tc.parseTimecodeSeconds('1:02:03.25'), 3723.25)
  assert.equal(tc.parseTimecodeSeconds('12:34.567'), 754.567)
})

test('parseTimecodeSeconds：严格拒绝画幅比、越界秒/分与非法字符串', () => {
  for (const bad of ['', '   ', '16:9', '4:3', '00:75', '99:99', '01:60:00', '01:00:60', '100:00', '100:00:00', '-00:03', '00:03:04:05', 'abc']) {
    assert.equal(tc.parseTimecodeSeconds(bad), null, `应拒绝非法时间码：${JSON.stringify(bad)}`)
  }
})

test('splitTimecodeSegments：识别单点时间码与多类时间段范围', () => {
  assert.deepEqual(tc.splitTimecodeSegments('00:03'), [
    { kind: 'timecode', text: '00:03', startSeconds: 3 },
  ])
  assert.deepEqual(tc.splitTimecodeSegments('1:25.5'), [
    { kind: 'timecode', text: '1:25.5', startSeconds: 85.5 },
  ])
  assert.deepEqual(tc.splitTimecodeSegments('01:02:03'), [
    { kind: 'timecode', text: '01:02:03', startSeconds: 3723 },
  ])
  assert.deepEqual(tc.splitTimecodeSegments('00:00–00:03'), [
    { kind: 'timecode', text: '00:00–00:03', startSeconds: 0, endSeconds: 3 },
  ])
  assert.deepEqual(tc.splitTimecodeSegments('0:04.2 - 0:08.5'), [
    { kind: 'timecode', text: '0:04.2 - 0:08.5', startSeconds: 4.2, endSeconds: 8.5 },
  ])
  assert.deepEqual(tc.splitTimecodeSegments('00:10~00:15'), [
    { kind: 'timecode', text: '00:10~00:15', startSeconds: 10, endSeconds: 15 },
  ])
  assert.deepEqual(tc.splitTimecodeSegments('00:03～00:06'), [
    { kind: 'timecode', text: '00:03～00:06', startSeconds: 3, endSeconds: 6 },
  ])
  assert.deepEqual(tc.splitTimecodeSegments('Fade out at 00:03.'), [
    { kind: 'text', text: 'Fade out at ' },
    { kind: 'timecode', text: '00:03', startSeconds: 3 },
    { kind: 'text', text: '.' },
  ])
})

test('splitTimecodeSegments：无空格中文正文内联切分', () => {
  assert.deepEqual(tc.splitTimecodeSegments('在00:00–00:03片头'), [
    { kind: 'text', text: '在' },
    { kind: 'timecode', text: '00:00–00:03', startSeconds: 0, endSeconds: 3 },
    { kind: 'text', text: '片头' },
  ])
  assert.deepEqual(tc.splitTimecodeSegments('调整00:00–00:03与00:05.5处节奏'), [
    { kind: 'text', text: '调整' },
    { kind: 'timecode', text: '00:00–00:03', startSeconds: 0, endSeconds: 3 },
    { kind: 'text', text: '与' },
    { kind: 'timecode', text: '00:05.5', startSeconds: 5.5 },
    { kind: 'text', text: '处节奏' },
  ])
})

test('splitTimecodeSegments：严格忽略画幅比、URL/端口、日期、标识符与非法时间', () => {
  const plainCases = [
    '画幅设为 16:9 或 4:3，保持 21:9 电影感',
    '服务运行在 localhost:8090 和 127.0.0.1:8080',
    '详情见 https://example.com:8080/watch?t=01:23&end=02:30',
    '发布日期 2026-12-20，记录于 2026-12-20 14:30 与 2026-12-20T00:03:15',
    '非法时间 99:99、00:75、00:03:99 以及倒序 00:10–00:05',
    '标识符 foo01:23bar 与版本号 v1.00:03 不应切分',
  ]
  for (const input of plainCases) {
    const segs = tc.splitTimecodeSegments(input)
    assert.deepEqual(segs, [{ kind: 'text', text: input }], `不应误切分：${input}`)
  }
})

test('splitTimecodeSegments：混合文本拼接后严格还原原文', () => {
  const samples = [
    '',
    '纯文本没有冒号',
    '参考 https://example.com:8080/watch?t=01:23，把 16:9 画面在00:00–00:03与00:05.5处加速（忽略 00:75 与 99:99）。',
    '在 2026-12-20 14:30 导出的版本里，请检查 0:04.2 - 0:08.5、00:10~00:15 以及 01:02:03！',
  ]
  for (const input of samples) {
    const segs = tc.splitTimecodeSegments(input)
    assert.equal(segs.map((s) => s.text).join(''), input)
  }
  const mixed = tc.splitTimecodeSegments(samples[2])
  const pills = mixed.filter((s) => s.kind === 'timecode')
  assert.deepEqual(pills, [
    { kind: 'timecode', text: '00:00–00:03', startSeconds: 0, endSeconds: 3 },
    { kind: 'timecode', text: '00:05.5', startSeconds: 5.5 },
  ])
})

test('Batch 2B-3 源码契约：Markdown 胶囊上下文、无读数隐藏上下文圆环与可点击引用筹码', () => {
  const md = src('features/chat/components/MarkdownText.tsx')
  assert.match(md, /MarkdownTimecodeContext/)
  assert.match(md, /className="md-timecode num"/)
  assert.match(md, /const LIVE_COMPONENTS = markdownComponents\(true\)/)
  assert.match(md, /const SETTLED_COMPONENTS = markdownComponents\(false\)/)

  const rp = src('features/workbench/components/RightPanel.tsx')
  assert.match(rp, /tokens=\{wbPromptTokens\}/)
  const composer = src('features/workbench/components/rightpanel/WorkbenchComposer.tsx')
  assert.match(composer, /props.tokens > 0 && props.windowSize/)
  assert.match(composer, /percentage != null \? <svg/)

  const thread = src('features/workbench/components/rightpanel/RightPanelThread.tsx')
  assert.match(thread, /className="wb-ref-chip is-seekable"/)
  assert.match(thread, /onSeekTime\(targetSeconds\)/)
})

test('片段预览只取正文里首个在当前成片内的有效时间段', () => {
  assert.deepEqual(tc.firstPreviewRange('`00:00–00:01` [00:01–00:02](example) 00:03 00:08–00:11 00:04–00:05.5 00:06–00:07', 10), { start: 4, end: 5.5 })
  assert.equal(tc.firstPreviewRange('00:01–00:01，00:05–00:04，```00:01–00:02```', 10), null)
  assert.equal(tc.firstPreviewRange('00:00–00:02', Infinity), null)
  assert.deepEqual(tc.firstPreviewRange('00:00–00:02', 2), { start: 0, end: 2 })
})
