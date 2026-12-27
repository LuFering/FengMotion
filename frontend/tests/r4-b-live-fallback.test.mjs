import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R4-B：实时预览登记去重（Maximum update depth 根因）与「实时没就绪 / 出错时放成片」的判定。 */
let server, reg, fb
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  reg = await server.ssrLoadModule('/live-preview/harness/registry.ts')
  fb = await server.ssrLoadModule('/src/features/workbench/model/liveFallback.ts')
})
after(async () => { await server?.close() })

test('defaultProps={{}} 每次新建对象：按内容比较视为相同', () => {
  assert.equal(reg.samePropsValue({}, {}), true)
  assert.equal(reg.samePropsValue({ a: 1, b: [1, { c: 'x' }] }, { a: 1, b: [1, { c: 'x' }] }), true)
  assert.equal(reg.samePropsValue(undefined, undefined), true)
})

test('内容不同、函数不同、类实例按引用：视为不同', () => {
  assert.equal(reg.samePropsValue({ a: 1 }, { a: 2 }), false)
  assert.equal(reg.samePropsValue({ a: 1 }, { a: 1, b: 1 }), false)
  assert.equal(reg.samePropsValue({ f: () => 1 }, { f: () => 1 }), false)
  assert.equal(reg.samePropsValue(new Date(0), new Date(0)), false)
  assert.equal(reg.samePropsValue([], {}), false)
})

test('同一 composition 用新的空 defaultProps 重复登记：只通知一次', () => {
  let n = 0
  const off = reg.subscribe(() => { n++ })
  const Comp = () => null
  const base = { id: 'R4B', component: Comp, durationInFrames: 150, fps: 30, width: 1920, height: 1080 }
  for (let i = 0; i < 50; i++) reg.registerComposition({ ...base, defaultProps: {} })
  assert.equal(n, 1)
  reg.registerComposition({ ...base, defaultProps: { title: 'x' } })
  assert.equal(n, 2)
  reg.unregisterComposition('R4B')
  off()
})

test('画面来源：无实时 → 成片；有成片时未就绪或运行出错 → 待命放成片；就绪 → 实时', () => {
  assert.equal(fb.liveStageMode(null, true), 'film')
  assert.equal(fb.liveStageMode({ meta: null, runtimeError: null }, true), 'standby')
  assert.equal(fb.liveStageMode({ meta: {}, runtimeError: 'boom' }, true), 'standby')
  assert.equal(fb.liveStageMode({ meta: {}, runtimeError: null }, true), 'live')
})

test('没有成片可放：实时自己显示加载与报错', () => {
  assert.equal(fb.liveStageMode({ meta: null, runtimeError: null }, false), 'live')
  assert.equal(fb.liveStageMode({ meta: {}, runtimeError: 'boom' }, false), 'live')
})

test('提示条：运行出错优先；编译失败但仍在实时时说明停在上一次结果；无错不显示', () => {
  assert.equal(fb.liveIssue(null, 'film'), null)
  assert.equal(fb.liveIssue({ buildError: 'bad', runtimeError: null, meta: null }, 'live').note, '首版画面尚未生成')
  assert.equal(fb.liveIssue({ buildError: null, runtimeError: null }, 'live'), null)
  const rt = fb.liveIssue({ buildError: 'b', runtimeError: 'r' }, 'standby')
  assert.equal(rt.kind, '实时预览出错'); assert.equal(rt.detail, 'r'); assert.equal(rt.note, '正在播放成片')
  assert.equal(fb.liveIssue({ buildError: 'b', runtimeError: null }, 'live').note, '画面停在上一次成功的结果')
})
