import assert from 'node:assert/strict'
import { test } from 'node:test'
import { launchTheme, nextPhase, shouldPlayIntro } from '../src/app/launch/state.ts'

test('片头只在桌面冷启动或显式重播时播放', () => {
  assert.equal(shouldPlayIntro(true, false, false), true)
  assert.equal(shouldPlayIntro(true, false, true), false)
  assert.equal(shouldPlayIntro(false, false, false), false)
  assert.equal(shouldPlayIntro(false, true, true), true)
})

test('三主题沿用设置，跟随系统时以当前明暗为准', () => {
  for (const theme of ['light', 'dark', 'tactile']) {
    assert.equal(launchTheme({ theme, followSystemTheme: false }, true), theme)
    assert.equal(launchTheme({ theme, followSystemTheme: true }, true), 'dark')
    assert.equal(launchTheme({ theme, followSystemTheme: true }, false), 'light')
  }
})

test('端口和首页必须同时就绪，等待时禁止跳过，提前就绪也完整播放苏醒', () => {
  assert.equal(nextPhase('compose', 'ready', false, 'sync'), 'compose')
  assert.equal(nextPhase('compose', 'ready', false, 'awake'), 'fly')
  for (const loading of ['backend', 'page']) {
    assert.equal(nextPhase('compose', loading, false, 'awake'), 'wait')
    assert.equal(nextPhase('wait', loading, false, 'skip'), 'wait')
  }
  assert.equal(nextPhase('wait', 'ready', false, 'sync'), 'fly')
  for (const phase of ['compose', 'wait', 'fly']) {
    assert.equal(nextPhase(phase, 'ready', false, 'skip'), 'finish')
    assert.equal(nextPhase(phase, 'failed', false, 'sync'), 'failed')
  }
})

test('减弱动效静态等候，飞行途中切换也立即收尾，不重播', () => {
  assert.equal(nextPhase('compose', 'backend', true, 'sync'), 'still')
  assert.equal(nextPhase('still', 'page', false, 'sync'), 'still')
  assert.equal(nextPhase('still', 'ready', true, 'sync'), 'finish')
  assert.equal(nextPhase('fly', 'ready', true, 'sync'), 'finish')
  assert.equal(nextPhase('finish', 'ready', false, 'awake'), 'finish')
  assert.equal(nextPhase('still', 'failed', true, 'sync'), 'failed')
})
