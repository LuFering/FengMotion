import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* 审计 9：跟随只看滚动方向，不再靠「输入后 800ms 内」的时间窗口 */
let server, sf
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  sf = await server.ssrLoadModule('/src/features/chat/model/scrollFollow.ts')
})
after(async () => { await server?.close() })

const at = (top, height = 2000, client = 600) => ({ top, height, client })

test('scrolling up away from the bottom stops following, however slow', () => {
  /* 慢慢拖滚动条：每次只上移一点，也没有任何输入事件 */
  assert.equal(sf.nextFollow(true, 1400, at(1380, 2400)), false)
})

test('content growing while following does not stop following', () => {
  /* 内容变高、位置没动：离底部远了，但方向不是往上 */
  assert.equal(sf.nextFollow(true, 1400, at(1400, 2400)), true)
})

test('back within the threshold resumes following', () => {
  assert.equal(sf.nextFollow(false, 1000, at(2000 - 600 - sf.FOLLOW_THRESHOLD)), true)
})

test('once away, scrolling down but not to the bottom keeps not following', () => {
  assert.equal(sf.nextFollow(false, 800, at(1000)), false)
})

test('sub-pixel jitter is not treated as scrolling up', () => {
  assert.equal(sf.nextFollow(true, 1400, at(1399.5, 2400)), true)
})
