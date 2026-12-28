import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  detectPlatform,
  mapLinuxDoubleClickGesture,
  parseGtkDecorationLayout,
  performWindowAction,
  resolveLinuxButtons,
  watchWindowState,
} from '../electron/build/window-chrome.cjs'

test('detectPlatform 正确映射系统平台', () => {
  assert.equal(detectPlatform('darwin'), 'macos')
  assert.equal(detectPlatform('win32'), 'windows')
  assert.equal(detectPlatform('linux'), 'linux')
  assert.equal(detectPlatform('freebsd'), 'linux')
})

test('parseGtkDecorationLayout 兼容引号、冒号两侧与非按钮项', () => {
  assert.deepEqual(parseGtkDecorationLayout("'close,minimize,maximize:'"), {
    leading: ['close', 'minimize', 'maximize'],
    trailing: [],
  })
  assert.deepEqual(parseGtkDecorationLayout('menu:minimize,maximize,close'), {
    leading: [],
    trailing: ['minimize', 'maximize', 'close'],
  })
  assert.deepEqual(parseGtkDecorationLayout('icon,close:minimize'), {
    leading: ['close'],
    trailing: ['minimize'],
  })
  assert.deepEqual(parseGtkDecorationLayout(':close'), {
    leading: [],
    trailing: ['close'],
  })
  assert.deepEqual(parseGtkDecorationLayout('close,minimize'), {
    leading: ['close', 'minimize'],
    trailing: [],
  })
  assert.deepEqual(parseGtkDecorationLayout(''), {
    leading: [],
    trailing: [],
  })
})

test('resolveLinuxButtons 在残缺布局（如 GNOME 默认 appmenu:close）时回退为左置完整三键', () => {
  assert.deepEqual(resolveLinuxButtons("'close,minimize,maximize:'"), {
    leading: ['close', 'minimize', 'maximize'],
    trailing: [],
  })
  assert.deepEqual(resolveLinuxButtons("'menu:minimize,maximize,close'"), {
    leading: [],
    trailing: ['minimize', 'maximize', 'close'],
  })
  assert.deepEqual(resolveLinuxButtons("'appmenu:close'"), {
    leading: ['close', 'minimize', 'maximize'],
    trailing: [],
  })
  assert.deepEqual(resolveLinuxButtons(''), {
    leading: ['close', 'minimize', 'maximize'],
    trailing: [],
  })
})

test('mapLinuxDoubleClickGesture 正确映射 GNOME 双击偏好', () => {
  assert.equal(mapLinuxDoubleClickGesture("'toggle-maximize'"), 'toggleMaximize')
  assert.equal(mapLinuxDoubleClickGesture("'minimize'"), 'minimize')
  assert.equal(mapLinuxDoubleClickGesture("'none'"), 'none')
  assert.equal(mapLinuxDoubleClickGesture("'lower'"), 'none')
})

function createMockWindow(initial = { maximized: false, fullscreen: false, focused: true }) {
  const state = { ...initial }
  const calls = []
  const listeners = new Map()
  const sent = []
  const win = {
    isMaximized: () => state.maximized,
    isFullScreen: () => state.fullscreen,
    isFocused: () => state.focused,
    isDestroyed: () => false,
    maximize: () => { state.maximized = true; calls.push('maximize') },
    unmaximize: () => { state.maximized = false; calls.push('unmaximize') },
    minimize: () => { calls.push('minimize') },
    setFullScreen: (flag) => { state.fullscreen = flag; calls.push(`fullscreen:${flag}`) },
    close: () => { calls.push('close') },
    webContents: { send: (ch, payload) => sent.push({ ch, payload }) },
    on: (ev, fn) => {
      const list = listeners.get(ev) ?? []
      list.push(fn)
      listeners.set(ev, list)
    },
    emit: (ev) => {
      for (const fn of listeners.get(ev) ?? []) fn()
    },
    state,
    calls,
    sent,
  }
  return win
}

test('performWindowAction 覆盖最小化、最大化/还原、全屏退出、双击偏好与关闭', () => {
  const win = createMockWindow()
  performWindowAction(win, 'toggleMaximize')
  assert.equal(win.state.maximized, true)
  performWindowAction(win, 'zoom')
  assert.equal(win.state.maximized, false)
  performWindowAction(win, 'toggleFullscreen')
  assert.equal(win.state.fullscreen, true)
  performWindowAction(win, 'toggleMaximize')
  assert.equal(win.state.fullscreen, false)
  performWindowAction(win, 'titleBarDoubleClick', 'linux', 'minimize')
  performWindowAction(win, 'titleBarDoubleClick', 'linux', 'none')
  performWindowAction(win, 'close')
  assert.deepEqual(win.calls, ['maximize', 'unmaximize', 'fullscreen:true', 'fullscreen:false', 'minimize', 'close'])
})

test('watchWindowState 对重复状态去重并推送变更', () => {
  const win = createMockWindow({ maximized: false, fullscreen: false, focused: true })
  watchWindowState(win)
  win.emit('focus')
  win.emit('focus')
  assert.equal(win.sent.length, 1)
  win.state.maximized = true
  win.emit('maximize')
  win.emit('maximize')
  assert.equal(win.sent.length, 2)
  assert.deepEqual(win.sent[1], {
    ch: 'fengmotion:window-state',
    payload: { maximized: true, fullscreen: false, focused: true },
  })
})
