import assert from 'node:assert/strict'
import test from 'node:test'
import { CATCH, HAND, HERO_SIZE, RESCUE_MS, nextRescue, rescueFrame } from '../src/features/robot/homeRescueModel.ts'

test('首页先亮相，再收起道具，圆脸留在首页直到切页', () => {
  const phases = []
  for (let phase = 'wipe'; phase && phases.length < 8; phase = nextRescue[phase]) phases.push(phase)
  assert.deepEqual(phases, ['wipe', 'notice', 'flight', 'land', 'hold', 'stow', 'resident'])
  assert.equal(RESCUE_MS.hold, 2000)
  assert.equal(nextRescue.resident, undefined)
  assert.deepEqual(Object.keys(RESCUE_MS), phases.slice(0, -1))
  assert.ok(Object.values(RESCUE_MS).every(ms => ms > 0))
})

for (const [width, diameter, x, y] of [[1440, 72, 530, 322], [900, 64, 476, 238], [720, 64, 385, 201]]) {
  test(width + 'px · 离开工位即放大，标志连续落到掌中，最终回到原行中点', () => {
    const from = { x: width / 2, y: 20 }
    const to = { x, y }
    const lost = { x: x + 130, y }
    const at = t => rescueFrame(t, from, to, lost, diameter)
    const start = at(0)
    assert.deepEqual(at(-1), start)
    assert.equal(start.x, from.x)
    assert.equal(start.y, from.y)
    assert.equal(start.scale * HERO_SIZE, 30)
    assert.equal(start.mark.scale, 0)
    assert.ok(at(.01).scale > start.scale)
    const before = at(CATCH - .00001)
    const meet = at(CATCH)
    assert.equal(before.caught, false)
    assert.equal(meet.caught, true)
    assert.ok(Math.hypot(before.mark.x - meet.mark.x, before.mark.y - meet.mark.y) < .1)
    assert.equal(meet.mark.x, meet.x + meet.scale * HAND.x)
    assert.equal(meet.mark.y, meet.y + meet.scale * HAND.y)
    assert.ok(Math.abs(meet.turn) < .001 && Math.abs(meet.mark.turn) < .001)
    assert.equal(meet.mark.scale, 1)
    assert.equal(meet.scale * HERO_SIZE, diameter)
    const end = at(1)
    assert.deepEqual(at(1.2), end)
    assert.equal(end.x, to.x)
    assert.equal(end.y, to.y)
    assert.equal(end.scale, meet.scale)
  })
}
