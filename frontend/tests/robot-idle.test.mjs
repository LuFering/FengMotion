import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  IDLE_ACT_SPECS,
  IDLE_GAP_MAX_MS,
  IDLE_GAP_MIN_MS,
  ROBOT_IDLE_ACTS,
  canRunIdlePerformance,
  isValidIdleAct,
  nextIdleGapMs,
  pickNextIdleAct,
  readPreviewIdleAct,
} from '../src/features/robot/robotIdle.ts'

const here = dirname(fileURLToPath(import.meta.url))
const src = (rel) => readFileSync(join(here, '..', 'src', rel), 'utf8')

test('pickNextIdleAct：首次优先从弹琴/哼曲中抽取', () => {
  assert.equal(pickNextIdleAct([], () => 0), 'piano')
  assert.equal(pickNextIdleAct([], () => 0.99), 'hum')
})

test('pickNextIdleAct：永不连续重复且一轮覆盖全部动作', () => {
  const history = []
  let seed = 0.13
  const rng = () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
  }

  for (let i = 0; i < ROBOT_IDLE_ACTS.length * 3; i++) {
    const next = pickNextIdleAct(history, rng)
    assert.ok(isValidIdleAct(next))
    if (history.length > 0) {
      assert.notEqual(next, history[history.length - 1], '不得连续重复同一动作')
    }
    history.push(next)
  }

  for (let cycle = 0; cycle < 3; cycle++) {
    const slice = history.slice(cycle * ROBOT_IDLE_ACTS.length, (cycle + 1) * ROBOT_IDLE_ACTS.length)
    assert.equal(new Set(slice).size, ROBOT_IDLE_ACTS.length, `第 ${cycle + 1} 轮应覆盖全部动作`)
  }
})

test('canRunIdlePerformance：严格遵守减弱动效、可见性与交互守门', () => {
  const base = {
    eligible: true,
    reduced: false,
    visible: true,
    hovering: false,
    focused: false,
    forcedAct: null,
  }
  assert.equal(canRunIdlePerformance(base), true)
  assert.equal(canRunIdlePerformance({ ...base, reduced: true }), false)
  assert.equal(canRunIdlePerformance({ ...base, visible: false }), false)
  assert.equal(canRunIdlePerformance({ ...base, eligible: false }), false)
  assert.equal(canRunIdlePerformance({ ...base, hovering: true }), false)
  assert.equal(canRunIdlePerformance({ ...base, focused: true }), false)

  // 预览 forcedAct 可绕过等待与悬停，但仍服从 reduced 与 visible 守门
  assert.equal(canRunIdlePerformance({ ...base, eligible: false, hovering: true, forcedAct: 'piano' }), true)
  assert.equal(canRunIdlePerformance({ ...base, reduced: true, forcedAct: 'piano' }), false)
  assert.equal(canRunIdlePerformance({ ...base, visible: false, forcedAct: 'piano' }), false)
})

test('readPreviewIdleAct 与 nextIdleGapMs 边界合法', () => {
  assert.equal(readPreviewIdleAct('?robotIdle=piano'), 'piano')
  assert.equal(readPreviewIdleAct('foo=1&robotIdle=curious'), 'curious')
  assert.equal(readPreviewIdleAct('?robotIdle=unknown'), null)
  assert.equal(readPreviewIdleAct(''), null)

  assert.equal(nextIdleGapMs(() => 0), IDLE_GAP_MIN_MS)
  assert.equal(nextIdleGapMs(() => 1), IDLE_GAP_MAX_MS)
})

test('IDLE_ACT_SPECS：节拍递增、时长合法且视线坐标不越界', () => {
  for (const act of ROBOT_IDLE_ACTS) {
    const spec = IDLE_ACT_SPECS[act]
    assert.ok(spec, `缺少动作编排: ${act}`)
    assert.equal(spec.id, act)
    assert.equal(readPreviewIdleAct(`?robotIdle=${act}`), act)
    assert.equal(spec.beats[0].atMs, 0)
    assert.ok(spec.durationMs >= 4000, `${act} 时长过短`)
    assert.ok(spec.beats.length >= 2, `${act} 节拍数量过少`)
    let prevAt = -1
    for (const beat of spec.beats) {
      assert.ok(beat.atMs > prevAt, `${act} 节拍时间戳必须严格递增`)
      assert.ok(beat.atMs < spec.durationMs, `${act} 节拍必须早于结束时间`)
      assert.ok(Math.abs(beat.gaze.x) <= 0.85 && Math.abs(beat.gaze.y) <= 0.85, `${act} 视线超出球面安全范围`)
      prevAt = beat.atMs
    }
  }
})

const at = (act, time) => IDLE_ACT_SPECS[act].beats.findLast(beat => beat.atMs <= time)

test('打板、追飞机与接星星：关键帧配合表情，收尾归中', () => {
  assert.equal(at('slate', 1760).expression, 'squeezed')
  assert.equal(at('slate', 2100).expression, 'wake')
  assert.ok(at('plane', 1350).gaze.x < 0 && at('plane', 2780).gaze.x > 0)
  assert.equal(at('plane', 3800).expression, 'squeezed')
  assert.equal(at('catch', 1300).expression, 'starry')
  assert.equal(at('catch', 3070).expression, 'starry')
  assert.equal(at('catch', 3740).expression, 'delighted')
  for (const act of ['slate', 'plane', 'catch']) {
    assert.deepEqual(IDLE_ACT_SPECS[act].beats.at(-1).gaze, { x: 0, y: 0 })
  }
})

test('拍立得：眯眼取景、单眼按快门、等相纸显影后再得意', () => {
  assert.equal(at('camera', 1380).expression, 'squint')
  assert.equal(at('camera', 1950).expression, 'wink')
  assert.equal(at('camera', 2760).expression, 'peek')
  assert.ok(at('camera', 3350).gaze.y < 0)
  assert.equal(at('camera', 4330).expression, 'hearts')
  assert.equal(at('camera', 4800).expression, 'bashful')
  assert.deepEqual(IDLE_ACT_SPECS.camera.beats.at(-1).gaze, { x: 0, y: 0 })
})

test('接爆米花：先看左手小桶，视线越过头顶，接稳后收尾', () => {
  assert.equal(at('popcorn', 1400).expression, 'peek')
  assert.equal(at('popcorn', 1640).expression, 'wake')
  assert.ok(at('popcorn', 2020).gaze.x < 0)
  assert.equal(at('popcorn', 2600).expression, 'dizzy')
  assert.ok(at('popcorn', 3410).gaze.x > 0)
  assert.equal(at('popcorn', 3800).expression, 'delighted')
  assert.equal(at('popcorn', 4280).expression, 'hearts')
  assert.deepEqual(IDLE_ACT_SPECS.popcorn.beats.at(-1).gaze, { x: 0, y: 0 })
})

test('胶片回卷先躲后看，热饮放下再舒展', () => {
  assert.equal(at('film', 1800).expression, 'squint')
  assert.equal(at('film', 2940).expression, 'squeezed')
  assert.equal(at('film', 3550).expression, 'peek')
  assert.ok(at('sip', 1210).gaze.x < 0)
  assert.equal(at('sip', 2500).expression, 'sleepy')
  assert.ok(at('sip', 4100).gaze.y < 0)
  for (const act of ['film', 'sip']) {
    assert.deepEqual(IDLE_ACT_SPECS[act].beats.at(-1).gaze, { x: 0, y: 0 })
  }
})

test('源码契约：道具层独立于 .fm-island 外且不硬编码十六进制色值', () => {
  const island = src('app/DynamicIsland.tsx')
  const stage = src('features/robot/RobotIdleStage.tsx')
  const css = src('app/styles/robot-idle.css')

  const islandEnd = island.indexOf('</IslandSatellite>')
  const stagePos = island.indexOf('<RobotIdleStage')
  assert.ok(islandEnd > 0 && stagePos > islandEnd, 'RobotIdleStage 必须渲染在 .fm-island 外')
  assert.match(stage, /aria-hidden="true"/)
  assert.match(css, /pointer-events:\s*none/)
  assert.match(css, /prefers-reduced-motion:\s*reduce/)
  assert.match(css, /data-motion="reduce"/)
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'robot-idle.css 禁止硬编码十六进制颜色')
})
