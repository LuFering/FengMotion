import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R3-S1 第三轮：自动发送的「没发出去」核对 + 停下原因只显示一处 + 卸载清理不读已置空的 ref。
   纯函数判定走 vite SSR 装载；结构性约束读源码核对。不发任何网络请求。 */

const root = fileURLToPath(new URL('..', import.meta.url))
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
let server, m
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/chat/model/homeAutoSend.ts')
})
after(async () => { await server?.close() })

const pending = (over = {}) => ({ sessionId: 's1', expectedText: '做一支 15 秒咖啡广告', expectedFiles: 0, fired: false, ...over })
const env = (over = {}) => ({
  activeSessionId: 's1', isServerSession: true, messagesLoaded: true, userMessageCount: 0,
  draftText: '做一支 15 秒咖啡广告', attachments: [], filesArrived: false,
  engine: { checking: false, unavailable: null }, busy: { locked: false, settling: false }, sendError: null,
  ...over,
})

test('submit 已发出：不停下，继续等结果', () => {
  assert.equal(m.afterHomeAutoSubmit('started'), null)
})

test('submit 静默没发（skipped）：立刻停下，并给出上方提示（不留在「等结果」）', () => {
  const halted = m.afterHomeAutoSubmit('skipped')
  assert.equal(halted?.kind, 'stop')
  assert.ok(halted.reason.length > 0)
  assert.notEqual(halted.shownInComposer, true)
  assert.match(m.homeAutoSendNote(halted.reason), /^没有自动发送：.+。确认后可手动发送。$/)
})

test('submit 被校验拦下（rejected）：停下，但原因已在输入框红字，不再重复', () => {
  const halted = m.afterHomeAutoSubmit('rejected')
  assert.equal(halted?.kind, 'stop')
  assert.equal(halted.shownInComposer, true)
})

test('已发出后出现 sendError：停下且标记 shownInComposer（只保留红字一处）', () => {
  const d = m.decideHomeAutoSend(pending({ fired: true }), env({ sendError: '服务器内部错误（桩）' }))
  assert.deepEqual(d, { kind: 'stop', reason: '服务器内部错误（桩）', shownInComposer: true })
})

test('其他停下原因（引擎、锁、附件）不带 shownInComposer：仍由上方说明', () => {
  const off = m.decideHomeAutoSend(pending(), env({ engine: { checking: false, unavailable: 'DeepSeek 未接入' } }))
  assert.equal(off.kind, 'stop'); assert.notEqual(off.shownInComposer, true)
  const locked = m.decideHomeAutoSend(pending(), env({ busy: { locked: true, settling: false } }))
  assert.equal(locked.kind, 'stop'); assert.notEqual(locked.shownInComposer, true)
})

test('已发出且出现用户消息：完成，不受 sendError 影响', () => {
  assert.deepEqual(m.decideHomeAutoSend(pending({ fired: true }), env({ userMessageCount: 1, sendError: 'x' })), { kind: 'done' })
})

test('结构：Conversation 只在原因未显示于输入框时才写 entryNote，且核对 submit 返回值', () => {
  const c = src('features/chat/Conversation.tsx')
  assert.match(c, /afterHomeAutoSubmit\(submit\(decision\.text\)\)/)
  assert.match(c, /if \(!halted\.shownInComposer\) setEntryNote/)
  assert.match(c, /decision\.kind === 'stop' && !decision\.shownInComposer\) setEntryNote/)
})

test('结构：send / submit 每个出口都返回提交结果', () => {
  const s = src('features/chat/hooks/reply/useSendMessage.ts')
  const body = s.slice(s.indexOf('const send = (text: string): HomeAutoSendSubmitResult'), s.indexOf('const sendToServer = async'))
  assert.ok(body.length > 0, '找不到 send 定义')
  /* 不允许出现裸 return（会让调用方拿到 undefined，被当成「没发」以外的状态） */
  assert.equal(/\breturn\s*\n/.test(body), false)
  assert.match(s, /const submit = \(text\?: string\): HomeAutoSendSubmitResult =>[\s\S]*?return result/)
})

test('结构：LeiBox 卸载清理 flush 用挂载时记下的 textarea，不读可能已置空的 ref', () => {
  const s = src('features/chat/components/leibox/useLeiBoxMount.ts')
  const cleanup = s.slice(s.lastIndexOf('return () => {'))
  assert.match(cleanup, /flushRef\.current\?\.\(boundTextarea\.value\)/)
  assert.equal(/textareaRef\.current\.value/.test(cleanup), false)
  assert.match(s, /textareaRef\.current = textarea\n\s*boundTextarea = textarea/)
})

test('结构：补进依赖的函数引用稳定（避免 effect / callback 每次渲染重跑）', () => {
  assert.match(src('features/chat/hooks/useChat.ts'), /const stopAiMessage = useCallback\([\s\S]*?\}, \[\]\)/)
  assert.match(src('features/chat/Conversation.tsx'), /const showProjectError = useCallback\([^\n]*\[\]\)/)
  assert.match(src('features/chat/hooks/reply/useReplyStreamState.ts'), /loadMessages, stopAiMessage, setReplyNote\]\)/)
})
