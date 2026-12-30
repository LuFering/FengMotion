import test from 'node:test'
import assert from 'node:assert/strict'
import { changedReceipt, faces, inputGaze } from '../src/features/robot/robotMood.ts'

test('不同结果各自响应，拒绝、失败不能误播完成表情', () => {
  const moods = ['success', 'failed', 'rejected'].map(outcome => changedReceipt([], [{ id: 'a', outcome }]).mood)
  assert.deepEqual(moods, ['done', 'failed', 'rejected'])
  assert.deepEqual(moods.map(mood => faces[mood]), ['delighted', 'furrow', 'squint'])
})

test('支持对更早一条操作做原位撤销，重新读取和移除记录不重播', () => {
  const before = [{ id: 'b', outcome: 'success' }, { id: 'a', outcome: 'success' }]
  const after = [before[0], { id: 'a', outcome: 'undone' }]
  assert.deepEqual(changedReceipt(before, after), { id: 'a', mood: 'undone' })
  assert.equal(changedReceipt(after, [...after]), undefined)
  assert.equal(changedReceipt(after, after.slice(1)), undefined)
  assert.equal(changedReceipt(after, []), undefined)
})

test('欢迎头像随输入方向移动，左侧回复的视线朝向输入框', () => {
  for (const welcome of [true, false]) {
    const start = inputGaze(0, welcome)
    const end = inputGaze(32, welcome)
    assert.ok(start.x < end.x && start.y > 0 && end.y > 0)
    assert.equal(start.x < 0, welcome)
    assert.deepEqual(inputGaze(20000, welcome), end)
  }
})
