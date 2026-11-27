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
