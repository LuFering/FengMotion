import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, formatMediaTime, geometryFormat
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ formatMediaTime } = await server.ssrLoadModule('/src/shared/lib/time.ts'))
  ;({ formatMediaTime: geometryFormat } = await server.ssrLoadModule('/src/features/workbench/model/previewGeometry.ts'))
})
after(async () => { await server?.close() })

test('媒体时间戳按毫秒四舍五入后拆分', () => {
  assert.equal(formatMediaTime(31.95), '00:31.950')
  assert.equal(formatMediaTime(10 + 1 / 30), '00:10.033')
  assert.equal(formatMediaTime(4), '00:04.000')
  assert.equal(formatMediaTime(0), '00:00.000')
  assert.equal(formatMediaTime(-1), '00:00.000')
})

test('进位不会出现 60 秒', () => {
  assert.equal(formatMediaTime(59.9996), '01:00.000')
  assert.equal(formatMediaTime(119.9999), '02:00.000')
})

test('工作台旧入口与 shared 是同一个函数（冻结签名不变）', () => {
  assert.equal(geometryFormat, formatMediaTime)
})
