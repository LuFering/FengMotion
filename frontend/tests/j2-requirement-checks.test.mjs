import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

/* J2：需求核对（契约 §14）—— result.checks 的规范化、成片卡核对行文案与状态 */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, turn
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  turn = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
})
after(async () => { await server?.close() })
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

const base = { requestId: 'r1', sessionId: 's1', userMessageId: 'u1', phase: 'completed', error: null, createdAt: '2026-11-26T10:00:00Z' }
const checks = {
  total: 7, passed: 6, missing: ['「用户已写下 120 万篇笔记」'], unverifiable: [], followUp: true,
  items: [
    { kind: 'aspect', label: '画幅 16:9', status: 'passed', detail: '实际 1920×1080' },
    { kind: 'duration', label: '时长 20 秒', status: 'passed', detail: '实际 20.0 秒（600 帧 @ 30 fps）' },
    { kind: 'text', label: '「Inkwell」', status: 'passed', detail: '源码里找到这串字' },
    { kind: 'text', label: '「每天一页」', status: 'passed', detail: '' },
    { kind: 'text', label: '「写下来，才记得住」', status: 'passed', detail: '' },
    { kind: 'text', label: '「用户已写下 120 万篇笔记」', status: 'missing', detail: '源码里没有找到这串字' },
    { kind: 'number', label: '120万', status: 'passed', detail: '' },
  ],
}
const rendered = (extra) => ({ ...base, state: 'rendered', result: { state: 'rendered', artifactPath: 'renders/v2.mp4', version: 2, width: 1920, height: 1080, fps: 30, durationInFrames: 600, ...extra } })

test('出片结论带上核对结果；缺失项时核对行显示缺什么、状态为需处理', () => {
  const t = turn.jobToTurn(rendered({ checks }))
  assert.equal(t.outcome.kind, 'rendered')
  assert.equal(t.outcome.checks.total, 7)
  assert.equal(t.outcome.checks.followUp, true)
  const s = turn.checksSummary(t.outcome.checks)
  assert.equal(s.text, '需求核对 6/7 · 缺：「用户已写下 120 万篇笔记」')
  assert.equal(s.status, 'failed')
})

test('全部满足 → 「需求核对全部通过」；只有无法核对 → 中性状态', () => {
  const all = turn.parseRequirementChecks({ ...checks, missing: [], items: checks.items.map((i) => ({ ...i, status: 'passed' })) })
  assert.deepEqual(turn.checksSummary(all), { text: '需求核对全部通过', status: 'done' })
  const partial = turn.parseRequirementChecks({ items: [
    { kind: 'text', label: '「A」', status: 'passed', detail: '' },
    { kind: 'duration', label: '时长 10 秒', status: 'unverifiable', detail: '读不到合成的实际时长' },
  ] })
  assert.deepEqual(turn.checksSummary(partial), { text: '需求核对 1/2 · 1 项无法自动核对', status: 'idle' })
})

test('缺失多于两项时只列两项并写总数', () => {
  const many = turn.parseRequirementChecks({ items: ['「A」', '「B」', '「C」'].map((label) => ({ kind: 'text', label, status: 'missing', detail: '' })) })
  assert.equal(turn.checksSummary(many).text, '需求核对 0/3 · 缺：「A」、「B」 等 3 项')
})

test('旧后端 / 没做核对 / 形状不对 → 不显示核对行，不编造「全部通过」', () => {
  assert.equal('checks' in turn.jobToTurn(rendered({})).outcome, false, '没做核对时结论里没有 checks 键')
  assert.equal(turn.parseRequirementChecks(null), null)
  assert.equal(turn.parseRequirementChecks({ total: 3, passed: 3, items: [] }), null)
  assert.equal(turn.parseRequirementChecks({ items: [{ label: 'x', status: 'weird' }] }), null)
  /* 计数以逐项为准，不信任后端汇总字段 */
  const p = turn.parseRequirementChecks({ total: 99, passed: 99, items: [{ kind: 'text', label: '「A」', status: 'missing', detail: '' }] })
  assert.equal(p.total, 1)
  assert.equal(p.passed, 0)
  assert.deepEqual(p.missing, ['「A」'])
})

test('成片卡两种变体都挂核对行；状态点走 status.ts 且旁边带文字', () => {
  const card = src('features/chat/components/RenderCard.tsx')
  assert.match(card, /<ChecksLine checks=\{outcome\.checks\} compact \/>/)
  assert.match(card, /<ChecksLine checks=\{outcome\.checks\} \/>/)
  assert.match(card, /statusOf\(summary\.status\)/)
  assert.match(card, /className="fm-dot"[^>]*\/>\s*<span className="rc-checks-text"/)
  assert.match(card, /不代表检查过画面/)
  assert.doesNotMatch(card, /<button/, '不手写裸 button')
})
