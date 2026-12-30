import assert from 'node:assert/strict'
import test from 'node:test'
import { DRAG_PX, TAP_FACES, pullOffset, releaseFace } from '../src/features/robot/robotGesture.ts'

test('欢迎头像短按、长按、轻拖和远拖彼此排斥，轻微手抖仍按点击处理', () => {
  assert.equal(releaseFace(DRAG_PX - 1, false), null)
  assert.equal(releaseFace(DRAG_PX - 1, true), 'hearts')
  assert.equal(releaseFace(DRAG_PX, true), 'delighted')
  assert.equal(releaseFace(42, false), 'delighted')
  assert.equal(releaseFace(98, false), 'dizzy')
  assert.deepEqual([...new Set(TAP_FACES)], ['bashful', 'starry', 'delighted', 'wink'])
})

test('欢迎头像位移左右对称，远拖逐渐收住，向下不侵入标题', () => {
  assert.deepEqual(pullOffset(0, 0), { x: 0, y: 0, turn: 0 })
  let last = 0
  for (const n of [1, 6, 12, 30, 80, 240, 5000]) {
    const a = pullOffset(n, n)
    const b = pullOffset(-n, -n)
    assert.equal(a.x, -b.x)
    assert.equal(a.turn, -b.turn)
    assert.ok(a.x >= last && a.x <= 42 && a.turn <= 18)
    assert.ok(a.y <= 10 && b.y >= -28)
    last = a.x
  }
})
