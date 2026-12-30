import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HERO_CYCLES, heroTimeline } from '../src/features/home/model/heroTimeline.ts'

function checkHandoff(outgoing, incoming, min, max) {
  const fraction = (incoming.start - outgoing.start) / outgoing.duration
  assert.ok(fraction >= min && fraction <= max, `交接点 ${fraction} 超出 ${min}–${max}`)
  assert.ok(incoming.end > outgoing.end)
}

test('三轮节奏随逗号位置顺延，完整落款后单独保留阅读时间', () => {
  assert.deepEqual(HERO_CYCLES.map(copy => [...copy.l1].length), [5, 6, 6])
  assert.deepEqual(HERO_CYCLES.map(copy => copy.durationSec), [9, 15, 6])
  const timelines = HERO_CYCLES.map(heroTimeline)
  const [base, ...longer] = timelines
  for (const t of timelines) {
    assert.equal(t.first[0].start, 0)
    assert.equal(t.first.at(-1).char, '，')
    checkHandoff(t.first.at(-1), t.curve, .8, .98)
    checkHandoff(t.curve, t.second[0], .75, .85)
    checkHandoff(t.keyword.at(-1), t.under, .8, .98)
    checkHandoff(t.under, t.seal, .85, 1)
    checkHandoff(t.seal, t.lead, .1, .6)
    assert.ok(t.textMs - t.lead.end >= 3000)
  }
  for (const t of longer) {
    const step = t.first[1].start - t.first[0].start
    assert.equal(t.curve.start - base.curve.start, step)
    assert.equal(t.textMs - base.textMs, step)
  }
})

test('按 Unicode 码点逐字推进，次行与关键词长度独立影响接笔和收笔', () => {
  const base = heroTimeline(HERO_CYCLES[0])
  const step = base.first[1].start
  for (const [l2a, kw] of [['到', '画'], ['走到另一片', '星空里'], ['', '𠮷祥']]) {
    const t = heroTimeline({ l1: '从𠮷字起，', l2a, kw })
    assert.equal(t.first.length, 5)
    assert.equal(t.curve.start, base.curve.start)
    const line = [...t.second, ...t.keyword]
    assert.deepEqual(line.map(b => b.char), [...l2a, ...kw])
    assert.equal(t.keyword[0].start, base.second[0].start + [...l2a].length * step)
    for (const beats of [t.first, line]) {
      for (let i = 1; i < beats.length; i++) {
        assert.equal(beats[i].start - beats[i - 1].start, step)
        assert.ok(beats[i].start < beats[i - 1].end)
      }
    }
    checkHandoff(t.keyword.at(-1), t.under, .8, .98)
    assert.equal(t.textMs - base.textMs, (line.length - base.second.length - base.keyword.length) * step)
  }
})
