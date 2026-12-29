import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  ESCAPE_DURATION_MS,
  ESCAPE_PANIC_BEATS,
  RETURN_DURATION_MS,
  ROBOT_ARRIVAL_SURVEY_BEATS,
  ROBOT_ARRIVAL_TOTAL_MS,
  canStartEscape,
  canStartRecall,
  escapeRobot,
  getRobotPresence,
  readPreviewPresence,
  readPreviewPresenceFreeze,
  recallRobot,
  resetRobotPresence,
  setRobotPresence,
  subscribeRobotPresence,
} from '../src/app/robotPresence.ts'

const here = dirname(fileURLToPath(import.meta.url))
const src = (rel) => readFileSync(join(here, '..', 'src', rel), 'utf8')

test('robotPresence 状态机：present -> escaping -> escaped -> returning -> present 及防重复触发', () => {
  resetRobotPresence()
  const events = []
  const unsub = subscribeRobotPresence(() => events.push(getRobotPresence().phase))

  try {
    assert.equal(getRobotPresence().phase, 'present')
    assert.equal(canStartEscape('present'), true)
    assert.equal(canStartRecall('present'), false)
    assert.equal(recallRobot(), false)

    assert.equal(escapeRobot('global-bot'), true)
    assert.equal(getRobotPresence().phase, 'escaping')
    assert.equal(getRobotPresence().target, 'global-bot')
    assert.equal(escapeRobot('global-bot'), false, '出逃途中禁止重复触发')

    setRobotPresence('escaped', 'global-bot')
    assert.equal(getRobotPresence().phase, 'escaped')
    assert.equal(canStartEscape('escaped'), false)
    assert.equal(canStartRecall('escaped'), true)

    assert.equal(recallRobot(), true)
    assert.equal(getRobotPresence().phase, 'returning')
    assert.equal(getRobotPresence().target, null)
    assert.equal(recallRobot(), false, '回位途中禁止重复触发')

    resetRobotPresence()
    assert.equal(getRobotPresence().phase, 'present')
    assert.deepEqual(events, ['escaping', 'escaped', 'returning', 'present'])
  } finally {
    unsub()
    resetRobotPresence()
  }
})

test('ESCAPE_PANIC_BEATS 与 ROBOT_ARRIVAL_SURVEY_BEATS 时序严格递增且视线不越界', () => {
  for (const [name, beats, limit] of [
    ['ESCAPE_PANIC_BEATS', ESCAPE_PANIC_BEATS, ESCAPE_DURATION_MS],
    ['ROBOT_ARRIVAL_SURVEY_BEATS', ROBOT_ARRIVAL_SURVEY_BEATS, ROBOT_ARRIVAL_TOTAL_MS],
  ]) {
    assert.ok(beats.length >= 3, `${name} 节拍数过少`)
    let prev = -1
    for (const beat of beats) {
      assert.ok(beat.atMs > prev, `${name} 时间戳必须严格递增`)
      assert.ok(beat.atMs < limit, `${name} 节拍必须早于总时长`)
      assert.ok(Math.abs(beat.gaze.x) <= 0.85 && Math.abs(beat.gaze.y) <= 0.85, `${name} 视线越界`)
      prev = beat.atMs
    }
  }
  assert.ok(RETURN_DURATION_MS >= 400)
})

test('readPreviewPresence 与 freeze 参数解析合法', () => {
  assert.equal(readPreviewPresence('?robotPresence=escaping'), 'escaping')
  assert.equal(readPreviewPresence('foo=1&robotPresence=escaped'), 'escaped')
  assert.equal(readPreviewPresence('?robotPresence=returning'), 'returning')
  assert.equal(readPreviewPresence('?robotPresence=invalid'), null)
  assert.equal(readPreviewPresence(''), null)

  assert.equal(readPreviewPresenceFreeze('?robotPresence=escaping&robotPresenceFreeze=1'), true)
  assert.equal(readPreviewPresenceFreeze('?robotPresence=escaping&robotPresenceFreeze=0'), false)
})

test('源码契约：EyeTracker 保持常驻挂载、逃生图标穿透点击且 CSS 零裸十六进制色值', () => {
  const island = src('app/DynamicIsland.tsx')
  const sign = src('app/RobotEscapeSign.tsx')
  const css = src('app/styles/robot-idle.css')

  assert.match(island, /<EyeTracker[\s\S]*?<RobotEscapeSign/, '逃生图标必须与常驻 EyeTracker 并列')
  assert.match(sign, /aria-hidden="true"/)
  assert.match(css, /\.fm-robot-escape-sign[\s\S]*?pointer-events:\s*none/)
  assert.match(css, /\.fm-island\[data-presence="escaped"\]\s+\.eyt\s*\{[\s\S]*?opacity:\s*0/)
  assert.match(css, /\.fm-island\[data-presence\]\s+\.eyt-ball/)
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'robot-idle.css 禁止硬编码十六进制颜色')
})
