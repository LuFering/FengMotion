import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
let server, api, client
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  api = (await server.ssrLoadModule('/src/api/index.ts')).studioHttpApi()
  client = await server.ssrLoadModule('/src/features/creation/services/creationClient.ts')
})
after(async () => { await server?.close() })

test('失败回复与卡片共用真实保稿信号，不能透传旧后台的保稿承诺', async () => {
  for (const state of ['cancelled', 'interrupted']) {
    for (const kept of [false, true]) {
      const input = { projectId: 'p', requestId: `${state}-${kept}`, intent: '调整颜色', sessionId: 's' }
      api.http.post = async () => ({ ...input, state, error: '后台重启，已经写入的改动仍保留', draftKept: kept })
      const result = await client.submitCreation(input)
      assert.equal(result.state, 'failed')
      assert.equal(result.reply.includes('保留在工作稿里'), kept)
      assert.ok(!result.reply.includes('已经写入的改动仍保留'))
      assert.match(result.reply, state === 'cancelled' ? /你停止/ : /后台重启/)
    }
  }
})

test('项目或作业消失时不再退避或误报连接中断', async () => {
  for (const failure of [{ httpStatus: 404 }, { code: 'not_found' }]) {
    let calls = 0
    api.http.get = async () => { calls++; throw failure }
    await assert.rejects(client.pollCreationJob({ projectId: 'missing', requestId: 'gone' }), error => error === failure)
    assert.equal(calls, 1)
  }
})
