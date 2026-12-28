import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R3-S2：恢复失败的归类与兜底文案 —— 错误体为空时不能只剩「没能恢复：」。 */
let server, m, errors
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/model/restoreFailure.ts')
  errors = await server.ssrLoadModule('/src/api/errors.ts')
})
after(async () => { await server?.close() })

const fromResponse = (status, payload = null) => errors.ApiError.fromResponse(status, payload, null)

test('409 空错误体：归为冲突，给出刷新重试文案', () => {
  const r = m.describeRestoreFailure(fromResponse(409))
  assert.equal(r.reason, 'conflict')
  assert.equal(r.message, '场景已被其他修改更新，请刷新后重试')
})

test('500 / 503 空错误体：写明 HTTP 状态', () => {
  const r = m.describeRestoreFailure(fromResponse(500))
  assert.equal(r.reason, 'rejected')
  assert.equal(r.message, '服务端处理失败（HTTP 500），请稍后重试')
  assert.match(m.describeRestoreFailure(fromResponse(503)).message, /HTTP 503/)
})

test('连不上：沿用现有连接失败文案', () => {
  const r = m.describeRestoreFailure(errors.ApiError.network(new Error('ECONNREFUSED')))
  assert.equal(r.reason, 'unreachable')
  assert.equal(r.message, '连不上本地服务，请确认后端已启动且地址正确。')
  /* 文案常量与 api 层保持同一句 */
  assert.equal(m.RESTORE_UNREACHABLE_MESSAGE, errors.userMessageForError(errors.ApiError.transport('network_error', '')))
})

test('连不上但 message 为空：仍有兜底', () => {
  const r = m.describeRestoreFailure(errors.ApiError.transport('network_error', ''))
  assert.equal(r.reason, 'unreachable')
  assert.equal(r.message, m.RESTORE_UNREACHABLE_MESSAGE)
})

test('服务端给了 message：原样使用，不被兜底覆盖', () => {
  const r = m.describeRestoreFailure(fromResponse(409, { error: { code: 'conflict', message: '版本 v3 已被提交' } }))
  assert.equal(r.reason, 'conflict')
  assert.equal(r.message, '版本 v3 已被提交')
})

test('业务错误码：noop / corrupt 归类正确且有兜底', () => {
  const noop = m.describeRestoreFailure(Object.assign(new Error(''), { httpStatus: 400, code: 'noop_restore' }))
  assert.equal(noop.reason, 'noop')
  assert.ok(noop.message.length > 0)
  const corrupt = m.describeRestoreFailure(Object.assign(new Error('  '), { httpStatus: 422, code: 'snapshot_corrupt' }))
  assert.equal(corrupt.reason, 'corrupt')
  assert.ok(corrupt.message.trim().length > 0)
})

test('其它 4xx 空错误体：说明被拒绝并带状态码', () => {
  const r = m.describeRestoreFailure(fromResponse(400))
  assert.equal(r.reason, 'rejected')
  assert.match(r.message, /HTTP 400/)
})

test('任意抛出物（null / 字符串）都不会产生空 message', () => {
  for (const thrown of [null, undefined, '', 'boom']) {
    const r = m.describeRestoreFailure(thrown)
    assert.ok(r.message.trim().length > 0, `thrown=${String(thrown)}`)
  }
})
