import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('各播放模式共享画面外上沿一处操作提示', () => {
  const read = name => readFileSync(new URL(`../src/features/workbench/components/stage/${name}.tsx`, import.meta.url), 'utf8')
  const monitor = read('WorkbenchMonitor')
  assert.equal(monitor.match(/\{notice\}/g)?.length, 1)
  assert.ok(monitor.indexOf('{notice}') < monitor.indexOf('<MonitorVisual'))
  assert.doesNotMatch(read('MonitorVisual'), /fw-mon-notice-inline|\{notice\}/)
})
