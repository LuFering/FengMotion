import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

/* N-FE-A / RC11：成片卡需求核对 —— 未满足项直接列白话原因，通过率低时醒目提示 */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, turn
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  turn = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
})
after(async () => { await server?.close() })
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

const item = (kind, label, status, detail = '') => ({ kind, label, status, detail })

test('四类未满足项都给白话原因，不出现「源码」', () => {
  const cases = [
    [item('text', '「用户已写下 120 万篇笔记」', 'missing', '源码里没有找到这串字（未检查画面，只核对源码文本）'), '缺：画面文字里没有「用户已写下 120 万篇笔记」'],
    [item('number', '120万', 'missing'), '缺：画面文字里没有数字 120万'],
    [item('duration', '时长 10 秒', 'missing', '实际 8.0 秒（240 帧 @ 30 fps）'), '时长不对：要 10 秒，实际 8.0 秒'],
    [item('aspect', '画幅 9:16', 'missing', '实际 1920×1080'), '画幅不对：要 9:16，实际 1920×1080'],
    [item('duration', '时长 10 秒', 'missing', ''), '时长不对：要 10 秒'],
  ]
  for (const [i, want] of cases) {
    const got = turn.missingReason(i)
    assert.equal(got, want)
    assert.ok(!got.includes('源码'), got)
  }
})

test('missingReasons 只列未找到项，按核对顺序', () => {
  const c = turn.parseRequirementChecks({ items: [
    item('text', '「A」', 'passed'),
    item('text', '「B」', 'missing'),
    item('duration', '时长 10 秒', 'unverifiable', '读不到合成的实际时长'),
    item('aspect', '画幅 9:16', 'missing', '实际 1920×1080'),
  ] })
  assert.deepEqual(turn.missingReasons(c), ['缺：画面文字里没有「B」', '画幅不对：要 9:16，实际 1920×1080'])
})

test('画面检查直接呈现时间段证据，其他核对类型不再误说成缺画面文字', () => {
  const cases = [
    [item('frames', '画面黑屏与空镜抽样检查', 'missing', '第 70–86 秒的抽样画面几乎全黑'), '第 70–86 秒的抽样画面几乎全黑'],
    [item('frames', '字幕截帧确认', 'missing'), '字幕截帧确认'],
    [item('audio', '成片带音频', 'missing', '源码里没有挂音轨'), '还未加入需要的音轨'],
    [item('audio', '成片带音频', 'missing', '没有引用用户上传的音频'), '还未确认使用了你提供的音频'],
    [item('captions', '字幕可见', 'missing'), '还未加入需要的字幕'],
    [item('captions', '不加字幕', 'missing'), '要求不加字幕，但仍发现字幕内容'],
    [item('duration_kept', '片长不变（改动前 15 秒）', 'missing', '实际 12.0 秒（360 帧 @ 30 fps）'), '片长改变了：改动前 15 秒，实际 12.0 秒'],
    [item('duration_kept', '片长不变（改动前 15 秒）', 'missing', '改动前 15 秒，现在 12.00 秒（360 帧）'), '片长改变了：改动前 15 秒，实际 12.00 秒'],
    [item('duration_kept', '片长不变（与改动前一致）', 'missing'), '片长没有保持不变'],
    [item('future_check', '颜色要求', 'missing', '需要确认'), '颜色要求：需要确认'],
    [item('future_check', '颜色要求', 'missing'), '颜色要求'],
  ]
  for (const [input, expected] of cases) assert.equal(turn.missingReason(input), expected)
})

test('低细节与缺帧保留无法核对，不显示为失败或全部通过', () => {
  const checks = turn.parseRequirementChecks({ items: [
    item('duration', '时长 15 秒', 'passed'),
    item('frames', '画面黑屏与空镜抽样检查', 'unverifiable', '抽样画面疑似有意留白，请确认'),
  ] })
  assert.deepEqual(turn.missingReasons(checks), [])
  assert.deepEqual(turn.checksSummary(checks), { text: '需求核对 1/2 · 1 项无法自动核对', status: 'idle' })
  assert.equal(turn.checksWarning(checks), null)
})

test('通过率低于 80% 且有缺失 → 醒目提示；否则不提示', () => {
  const mk = (passed, missing, unverifiable = 0) => turn.parseRequirementChecks({ items: [
    ...Array.from({ length: passed }, (_, i) => item('text', `「p${i}」`, 'passed')),
    ...Array.from({ length: missing }, (_, i) => item('text', `「m${i}」`, 'missing')),
    ...Array.from({ length: unverifiable }, (_, i) => item('text', `「u${i}」`, 'unverifiable')),
  ] })
  assert.equal(turn.checksWarning(mk(3, 3)), '这一版可能没达到你的要求', '3/6')
  assert.equal(turn.checksWarning(mk(6, 1)), null, '6/7 ≈ 86% 不提示，只列缺失项')
  assert.equal(turn.checksWarning(mk(4, 1)), null, '4/5 = 80% 不提示')
  assert.equal(turn.checksWarning(mk(1, 0, 3)), null, '只有无法核对、没有缺失 → 不提示')
  assert.equal(turn.checksWarning(mk(5, 0)), null)
})

test('成片卡核对行接上醒目提示与白话原因，「查看全部」仍保留逐项清单', () => {
  const card = src('features/chat/components/RenderCard.tsx')
  assert.match(card, /checksWarning\(checks\)/)
  assert.match(card, /missingReasons\(checks\)/)
  assert.match(card, /className="rc-checks-missing"/)
  assert.match(card, /className="rc-checks-warn"/)
  assert.match(card, /查看全部/)
  const css = src('features/chat/styles/components/render-card.css')
  assert.match(css, /\.rc-checks-missing/)
  assert.match(css, /\.rc-checks\[data-warn="true"\]/)
})
