import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  ESCAPE_DURATION_MS,
  ESCAPE_PANIC_BEATS,
  FLIGHT_START_MS,
  phaseForDestination,
  RETURN_BEATS,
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
} from '../src/features/robot/robotPresence.ts'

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

test('欢迎页入场和回位可打断，历史与及时提交直接落在最新回复', () => {
  assert.equal(phaseForDestination('present', 'welcome', true), 'escaping')
  assert.equal(phaseForDestination('escaping', null, true), 'present')
  assert.equal(phaseForDestination('escaped', null, true), 'returning')
  assert.equal(phaseForDestination('returning', 'welcome', true), 'escaped')
  for (const phase of ['present', 'escaping', 'escaped', 'returning']) {
    assert.equal(phaseForDestination(phase, 'reply', true), 'escaped')
    assert.equal(phaseForDestination(phase, 'welcome', false), 'escaped')
    assert.equal(phaseForDestination(phase, null, false), 'present')
  }
})

test('闭眼后才飞离顶栏，抵达后的环顾最后停在笑眼', () => {
  assert.ok(ESCAPE_PANIC_BEATS.at(-1).atMs < FLIGHT_START_MS)
  assert.ok(FLIGHT_START_MS < ESCAPE_DURATION_MS)
  assert.equal(ROBOT_ARRIVAL_SURVEY_BEATS.at(-1).expression, 'delighted')
})

test('ESCAPE_PANIC_BEATS 严格演绎 furrow -> panic -> squeezed 三幕递进', () => {
  const sequence = ESCAPE_PANIC_BEATS.map((b) => b.expression)
  const firstFurrow = sequence.indexOf('furrow')
  const firstPanic = sequence.indexOf('panic')
  const firstSqueezed = sequence.indexOf('squeezed')
  assert.ok(firstFurrow >= 0 && firstPanic > firstFurrow && firstSqueezed > firstPanic, `表情递进错误: ${sequence.join(' -> ')}`)

  assert.deepEqual(RETURN_BEATS.map((b) => b.expression), ['wake', 'happy'])
})

test('ESCAPE_PANIC_BEATS / RETURN_BEATS / ROBOT_ARRIVAL_SURVEY_BEATS 时序严格递增且视线不越界', () => {
  for (const [name, beats, limit] of [
    ['ESCAPE_PANIC_BEATS', ESCAPE_PANIC_BEATS, ESCAPE_DURATION_MS],
    ['RETURN_BEATS', RETURN_BEATS, RETURN_DURATION_MS],
    ['ROBOT_ARRIVAL_SURVEY_BEATS', ROBOT_ARRIVAL_SURVEY_BEATS, ROBOT_ARRIVAL_TOTAL_MS],
  ]) {
    assert.ok(beats.length >= 2, `${name} 节拍数过少`)
    let prev = -1
    for (const beat of beats) {
      assert.ok(beat.atMs > prev, `${name} 时间戳必须严格递增`)
      assert.ok(beat.atMs < limit, `${name} 节拍必须早于总时长`)
      assert.ok(Math.abs(beat.gaze.x) <= 0.85 && Math.abs(beat.gaze.y) <= 0.85, `${name} 视线越界`)
      prev = beat.atMs
    }
  }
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

test('源码契约：整圆缩无/长出、颤动电波 + 三臂螺旋漩涡 + 闪星（无汗珠残留）且零硬编码色值', () => {
  const island = src('app/DynamicIsland.tsx')
  const sign = src('app/RobotEscapeSign.tsx')
  const stage = src('features/robot/RobotIdleStage.tsx')
  const css = src('app/styles/robot-idle.css')

  assert.match(island, /className="fm-robot-body"[\s\S]*?<EyeTracker[\s\S]*?<\/span>[\s\S]*?<RobotEscapeSign/)
  assert.match(sign, /fm-robot-escape-disc/)
  assert.match(sign, /aria-hidden="true"/)
  assert.match(stage, /fm-rp-shiver/)
  assert.match(stage, /fm-rp-spiral-arm/)
  assert.match(stage, /fm-rp-vanish-star/)
  assert.doesNotMatch(stage, /sweat/i, '已按设计确认移除汗珠元素')
  assert.doesNotMatch(css, /sweat/i, '已清理汗珠样式')
  assert.match(css, /\.fm-robot-escape-sign[\s\S]*?pointer-events:\s*none/)
  assert.match(css, /\.fm-island\[data-presence="escaped"\]\s+\.fm-robot-body\s*\{[\s\S]*?opacity:\s*0/)
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'robot-idle.css 禁止硬编码十六进制颜色')
})
