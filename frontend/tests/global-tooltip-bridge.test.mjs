/**
 * 全站统一悬浮注释（GlobalTooltipBridge / globalTooltipModel）回归测试：
 * - 解析原生 title，自动提取末尾快捷键键帽且不误拆普通中文说明；
 * - 贴近顶栏自动翻折下方，水平夹紧视口不裁切；
 * - 验证 App 挂载 GlobalTooltipBridge 并复用全站 .fm-tooltip 样式。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, model

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  model = await server.ssrLoadModule('/src/app/globalTooltipModel.ts')
})

after(async () => {
  await server?.close()
})

const readRel = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('parseNativeTooltip：保留普通文案，精准拆分末尾快捷键键帽', () => {
  assert.deepEqual(model.parseNativeTooltip('刷新项目'), { label: '刷新项目', kbd: [] })
  assert.deepEqual(model.parseNativeTooltip('快速搜索 (Ctrl+K)'), { label: '快速搜索', kbd: ['Ctrl', 'K'] })
  assert.deepEqual(model.parseNativeTooltip('检索全部（/）'), { label: '检索全部', kbd: ['/'] })
  assert.deepEqual(model.parseNativeTooltip('打开项目（进入工作台）'), { label: '打开项目（进入工作台）', kbd: [] })
  assert.deepEqual(model.parseNativeTooltip('   '), { label: '', kbd: [] })
})

test('computeTooltipPosition：靠近顶栏自动翻折下方，且严格夹紧视口边界', () => {
  const nearTop = model.computeTooltipPosition(
    { left: 10, top: 44, right: 38, bottom: 72, width: 28, height: 28 },
    { width: 120, height: 28 },
    { width: 1280, height: 800 },
  )
  assert.equal(nearTop.side, 'bottom')
  assert.equal(nearTop.x, 8)
  assert.equal(nearTop.y, 80)

  const midPage = model.computeTooltipPosition(
    { left: 1240, top: 300, right: 1268, bottom: 328, width: 28, height: 28 },
    { width: 120, height: 28 },
    { width: 1280, height: 800 },
  )
  assert.equal(midPage.side, 'top')
  assert.equal(midPage.x, 1152)
  assert.equal(midPage.y, 264)
})

test('全局桥接已接入 App 并跳过 Radix tooltip-trigger 避免双提示', () => {
  const app = readRel('src/app/App.tsx')
  const bridge = readRel('src/app/GlobalTooltipBridge.tsx')
  const css = readRel('src/styles/fm-components.css')
  const projects = readRel('src/features/project/ProjectsHome.tsx')

  assert.match(app, /<GlobalTooltipBridge\s*\/>/)
  assert.match(bridge, /data-slot.*tooltip-trigger/)
  assert.match(bridge, /fm-tooltip fm-tooltip-global/)
  assert.match(css, /\.fm-tooltip\.fm-tooltip-global\s*\{[\s\S]*position:\s*fixed;/)
  assert.match(projects, /<HintTooltip label="刷新项目"/)
})
