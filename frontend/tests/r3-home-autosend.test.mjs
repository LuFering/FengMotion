import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R3：首页「开始」后自动发送一次。纯函数判定 + 闸门，不发网络请求。 */

let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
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
const img = (over = {}) => ({ name: 'logo.png', source: 'asset', mimeType: 'image/png', ...over })

test('纯文本：就绪即发送，文字取草稿', () => {
  const d = m.decideHomeAutoSend(pending(), env())
  assert.deepEqual(d, { kind: 'send', text: '做一支 15 秒咖啡广告' })
})

test('纯文本：会话不匹配 / 消息未装载 / 草稿未就位 / 引擎检测中 都只等待', () => {
  assert.equal(m.decideHomeAutoSend(pending(), env({ activeSessionId: 's2' })).kind, 'idle')
  assert.equal(m.decideHomeAutoSend(null, env()).kind, 'idle')
  assert.equal(m.decideHomeAutoSend(pending(), env({ messagesLoaded: false })).waitingFor, 'messages')
  assert.equal(m.decideHomeAutoSend(pending(), env({ draftText: '' })).waitingFor, 'draft')
  assert.equal(m.decideHomeAutoSend(pending(), env({ engine: { checking: true, unavailable: null } })).waitingFor, 'engine')
  assert.equal(m.decideHomeAutoSend(pending(), env({ busy: { locked: false, settling: true } })).waitingFor, 'busy')
})

test('带附件：没到齐、上传中都等，全部有 fileId 后才发', () => {
  const p = pending({ expectedFiles: 1 })
  const notYet = m.decideHomeAutoSend(p, env())
  assert.equal(notYet.kind, 'wait'); assert.equal(notYet.waitingFor, 'upload'); assert.equal(notYet.filesArrived, false)
  const uploading = m.decideHomeAutoSend(p, env({ attachments: [img({ uploading: true })] }))
  assert.equal(uploading.kind, 'wait'); assert.equal(uploading.waitingFor, 'upload'); assert.equal(uploading.filesArrived, true)
  const ready = m.decideHomeAutoSend(p, env({ attachments: [img({ fileId: 'f-1' })] }))
  assert.equal(ready.kind, 'send')
  /* 到齐过之后用户移除了附件：不再等数量，直接发 */
  assert.equal(m.decideHomeAutoSend(p, env({ attachments: [], filesArrived: true })).kind, 'send')
})

test('带附件：上传失败 / 非图片 / 本地会话 都停下并给原因', () => {
  const p = pending({ expectedFiles: 1 })
  const failed = m.decideHomeAutoSend(p, env({ attachments: [img({ uploadError: '网络中断' })] }))
  assert.equal(failed.kind, 'stop'); assert.match(failed.reason, /logo\.png/); assert.match(failed.reason, /网络中断/)
  const pdf = m.decideHomeAutoSend(p, env({ attachments: [img({ name: 'a.pdf', mimeType: 'application/pdf', fileId: 'f' })] }))
  assert.equal(pdf.kind, 'stop')
  assert.equal(m.decideHomeAutoSend(p, env({ isServerSession: false, attachments: [img({ fileId: 'f' })] })).kind, 'stop')
})

test('引擎不可用 / 输入被任务锁住：不发送，停下并说明', () => {
  const off = m.decideHomeAutoSend(pending(), env({ engine: { checking: false, unavailable: 'DeepSeek 未接入' } }))
  assert.deepEqual(off, { kind: 'stop', reason: 'DeepSeek 未接入' })
  assert.equal(m.homeAutoSendNote(off.reason), '没有自动发送：DeepSeek 未接入。确认后可手动发送。')
  assert.equal(m.decideHomeAutoSend(pending(), env({ busy: { locked: true, settling: false } })).kind, 'stop')
  /* 首页只带了附件没写字：不发，停下说明 */
  assert.equal(m.decideHomeAutoSend(pending({ expectedText: '  ' }), env({ draftText: '' })).kind, 'stop')
})

test('已发出后：出现用户消息算完成，发送报错停下（草稿由发送路径保留）', () => {
  const fired = pending({ fired: true })
  assert.equal(m.decideHomeAutoSend(fired, env()).waitingFor, 'result')
  assert.equal(m.decideHomeAutoSend(fired, env({ userMessageCount: 1 })).kind, 'done')
  const err = m.decideHomeAutoSend(fired, env({ sendError: '服务暂时不可用。' }))
  assert.equal(err.kind, 'stop')
  assert.equal(m.homeAutoSendNote(err.reason), '没有自动发送：服务暂时不可用。确认后可手动发送。')
  /* 用户抢先手动发了：不再自动发 */
  assert.equal(m.decideHomeAutoSend(pending(), env({ userMessageCount: 1 })).kind, 'done')
})

test('重复触发只发一次：闸门按 sessionId 绑定，StrictMode 双跑也只放行第一次', () => {
  const gate = m.createHomeAutoSendGate()
  let sent = 0
  const run = (sid) => {
    const d = m.decideHomeAutoSend(pending({ sessionId: sid, fired: gate.has(sid) }), env({ activeSessionId: sid }))
    if (d.kind === 'send' && gate.claim(sid)) sent += 1
  }
  run('s1'); run('s1'); run('s1')
  assert.equal(sent, 1)
  /* 第二次判定已处于 fired 态：只等结果，不会再给 send */
  assert.equal(m.decideHomeAutoSend(pending({ fired: gate.has('s1') }), env()).kind, 'wait')
  run('s2')
  assert.equal(sent, 2, '另一条会话各自一次')
})

test('J1-1：MP4/MOV/WebM 视频、MP3/WAV/M4A 音频与图片同口径放行，PDF/SVG 仍停下', () => {
  const p = pending({ expectedFiles: 1 })
  for (const mimeType of ['video/mp4', 'video/quicktime', 'video/webm', 'audio/mpeg', 'audio/wav', 'audio/x-m4a', 'audio/mp4']) {
    const d = m.decideHomeAutoSend(p, env({ attachments: [img({ name: 'clip', mimeType, fileId: 'f' })] }))
    assert.equal(d.kind, 'send', mimeType)
  }
  for (const mimeType of ['application/pdf', 'image/svg+xml', '']) {
    const d = m.decideHomeAutoSend(p, env({ attachments: [img({ name: 'x', mimeType, fileId: 'f' })] }))
    assert.equal(d.kind, 'stop', mimeType)
    assert.match(d.reason, /MP4\/MOV\/WebM 视频/)
  }
})
