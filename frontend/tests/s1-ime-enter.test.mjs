import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* S1：输入法选词确认的 Enter 不得被当成发送 / 提交 */
let server, ime
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ime = await server.ssrLoadModule('/src/features/chat/model/imeEnter.ts')
})
after(async () => { await server?.close() })

const enter = (extra = {}) => ({ key: 'Enter', keyCode: 13, ...extra })

test('plain Enter submits, Shift+Enter does not', () => {
  assert.equal(ime.isSubmitEnter(enter(), false, null, 1000), true)
  assert.equal(ime.isSubmitEnter(enter({ shiftKey: true }), false, null, 1000), false)
})

test('Enter while composing (native flag) does not submit', () => {
  assert.equal(ime.isSubmitEnter(enter({ isComposing: true }), false, null, 1000), false)
})

test('Enter while host-tracked composing does not submit', () => {
  assert.equal(ime.isSubmitEnter(enter(), true, null, 1000), false)
})

test('keyCode 229 Enter after compositionend does not submit', () => {
  assert.equal(ime.isSubmitEnter(enter({ keyCode: 229 }), false, 990, 1000), false)
  assert.equal(ime.isImeEnter({ key: 'Process', keyCode: 229 }, false, null, 1000), true)
})

test('Enter right after compositionend is the IME echo, later Enter submits', () => {
  assert.equal(ime.isSubmitEnter(enter(), false, 1000, 1000 + ime.IME_SETTLE_MS - 1), false)
  assert.equal(ime.isSubmitEnter(enter(), false, 1000, 1000 + ime.IME_SETTLE_MS + 1), true)
})

test('non-Enter keys are never treated as IME Enter', () => {
  assert.equal(ime.isImeEnter({ key: 'a', keyCode: 65 }, true, null, 1000), false)
})

test('tracker: start → Enter blocked → end → echo blocked → later Enter submits', () => {
  let t = 0
  const tr = ime.createImeTracker(() => t)
  tr.start()
  assert.equal(tr.isSubmitEnter(enter()), false)
  t = 500; tr.end()
  t = 510
  assert.equal(tr.isSubmitEnter(enter()), false)
  t = 900
  assert.equal(tr.isSubmitEnter(enter()), true)
})

test('首页、工作台和 Bot 的两档发送键保留换行与修饰键', () => {
  for (const mode of ['enter', 'mod-enter']) {
    assert.equal(ime.matchesSendKey(enter(), mode), mode === 'enter')
    assert.equal(ime.matchesSendKey({ key: 'Tab' }, mode), false)
    for (const modifiers of [{}, { ctrlKey: true }, { metaKey: true }]) {
      assert.equal(ime.matchesSendKey(enter({ ...modifiers, shiftKey: true }), mode), false)
      assert.equal(ime.matchesSendKey(enter({ ...modifiers, altKey: true }), mode), false)
    }
    assert.ok(ime.matchesSendKey(enter({ ctrlKey: true }), mode))
    assert.ok(ime.matchesSendKey(enter({ metaKey: true }), mode))
  }
})
