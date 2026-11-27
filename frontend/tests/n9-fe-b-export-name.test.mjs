import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* N-FE-B（RC10）：导出文件名用「项目名-v版本号.mp4」，不再是内部 id */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, m
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useWorkbenchExport.tsx')
})
after(async () => { await server?.close() })

test('项目名 + 版本号 + 扩展名', () => {
  assert.equal(m.exportFileName('耳机宣传', 3, '/api/projects/p/renders/project-1795-e3db.mp4'), '耳机宣传-v3.mp4')
})

test('去掉文件系统不允许的字符，空名退回 FengMotion', () => {
  assert.equal(m.exportFileName('a/b:c*?"<>|  d', 1), 'abc d-v1.mp4')
  assert.equal(m.exportFileName('   ', 2), 'FengMotion-v2.mp4')
  assert.equal(m.exportFileName(null, 2), 'FengMotion-v2.mp4')
})

test('沿用产物扩展名（带查询串也认）', () => {
  assert.equal(m.exportFileName('片', 4, '/x/out.webm?v=1'), '片-v4.webm')
  assert.equal(m.exportFileName('片', 4, '/x/out'), '片-v4.mp4')
})

test('浏览器环境的落点说明', () => {
  assert.match(m.exportWhereNote(), /下载/)
})
