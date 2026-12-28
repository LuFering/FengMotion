/**
 * Stage 5-A 回归：性能（ResizeObserver / Card Memo / 路由级 React.lazy 拆分）、
 * 统一减弱动效（data-motion="reduce" + prefers-reduced-motion）、
 * 首页 ObjectURL 释放、Markdown 图片 CLS 预留，以及工程清理。
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, morphMod

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  morphMod = await server.ssrLoadModule('/src/features/home/hooks/useHomeMorphMenu.ts')
})

after(async () => {
  await server?.close()
})

const readRel = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const existsRel = (p) => existsSync(new URL(`../${p}`, import.meta.url))

/* ------------------------------------------------------------------ */
/* 1. WorkbenchPreviewCompare: CompareRegionBox ResizeObserver         */
/* ------------------------------------------------------------------ */

test('WorkbenchPreviewCompare：CompareRegionBox 使用 ResizeObserver 监听媒体与宿主容器并干净卸载', () => {
  const code = readRel('src/features/workbench/components/WorkbenchPreviewCompare.tsx')
  const start = code.indexOf('function CompareRegionBox')
  assert.ok(start > 0, '应存在 CompareRegionBox 定义')
  const fnBody = code.slice(start)
  assert.match(fnBody, /new ResizeObserver\(measure\)/)
  assert.match(fnBody, /observer\?\.observe\(element\)/)
  assert.match(fnBody, /observer\?\.observe\(host\)/)
  assert.match(fnBody, /observer\?\.disconnect\(\)/)
  assert.doesNotMatch(fnBody, /tickSeconds/, '不应在视频每次 timeupdate 时销毁重建 ResizeObserver')
})

/* ------------------------------------------------------------------ */
/* 2. Card Memoization: AssetCanvas & FxContent                        */
/* ------------------------------------------------------------------ */

test('AssetCanvas 与 FxContent：卡片项渲染器均使用 React.memo 隔离无关重渲染', () => {
  const assetCanvas = readRel('src/features/assets/components/AssetCanvas.tsx')
  assert.match(assetCanvas, /const AssetMediaCard = memo\(function AssetMediaCard/)
  assert.match(assetCanvas, /const AssetFileRow = memo\(function AssetFileRow/)

  const fxContent = readRel('src/features/fx/components/FxContent.tsx')
  assert.match(fxContent, /const FxCard = memo\(function FxCard/)
})

/* ------------------------------------------------------------------ */
/* 3. Unified Reduced Motion: tokens.css + useHomeMorphMenu.ts         */
/* ------------------------------------------------------------------ */

test('tokens.css：同时定义 html[data-motion="reduce"] 与 prefers-reduced-motion 统一归零动效变量与过渡', () => {
  const css = readRel('src/styles/tokens.css')
  assert.match(css, /html\[data-motion="reduce"\]\s*\{[\s\S]*--fm-dur-micro:\s*0ms;[\s\S]*--fm-dur-panel:\s*0ms;[\s\S]*--fm-motion-fast:\s*0ms;[\s\S]*--fm-motion-medium:\s*0ms;[\s\S]*--fm-motion-slow:\s*0ms;/)
  assert.match(css, /html\[data-motion="reduce"\] \*,[\s\S]*animation-duration:\s*0\.01ms !important;[\s\S]*transition-duration:\s*0\.01ms !important;/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
})

test('首页两级菜单始终向下，短窗口为目录让出空间且不把按钮移出视口', () => {
  const place = morphMod.homeMenuPlacement
  const viewport = { top: 40, bottom: 872 }
  assert.deepEqual(place({ top: 480, bottom: 512 }, viewport), { side: 'bottom', available: 341, scrollBy: 0 })
  assert.deepEqual(place({ top: 190.2, bottom: 222.2 }, { top: 40, bottom: 490 }), { side: 'bottom', available: 248, scrollBy: 0 })
  assert.deepEqual(place({ top: 220, bottom: 252 }, { top: 40, bottom: 400 }), { side: 'bottom', available: 129, scrollBy: 95 })
  assert.deepEqual(place({ top: 80, bottom: 112 }, { top: 40, bottom: 128 }), { side: 'bottom', available: 0, scrollBy: 40 })
})

test('useHomeMorphMenu：prefersReducedMotion 同时识别系统偏好与 data-motion="reduce"', () => {
  const code = readRel('src/features/home/hooks/useHomeMorphMenu.ts')
  assert.match(code, /document\.documentElement\.dataset\.motion === 'reduce'/)
  assert.match(code, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/)

  const osOff = () => ({ matches: false })
  const osOn = () => ({ matches: true })
  assert.equal(morphMod.prefersReducedMotion({ matchMedia: osOff, motionAttr: 'normal' }), false)
  assert.equal(morphMod.prefersReducedMotion({ matchMedia: osOff, motionAttr: 'reduce' }), true)
  assert.equal(morphMod.prefersReducedMotion({ matchMedia: osOn, motionAttr: 'normal' }), true)
  assert.equal(morphMod.prefersReducedMotion({ matchMedia: osOn, motionAttr: 'reduce' }), true)
})

/* ------------------------------------------------------------------ */
/* 4. Home ObjectURL Memory Cleanup                                    */
/* ------------------------------------------------------------------ */

test('Home.tsx：发送与卸载释放 ObjectURL，保留草稿、发送守卫与原版首屏轮转', () => {
  const code = readRel('src/features/home/Home.tsx')
  const revokeCalls = code.match(/URL\.revokeObjectURL\(/g) ?? []
  assert.ok(revokeCalls.length >= 4, `应覆盖超限丢弃、单条移除、发送清空、卸载清理四处释放，实际 ${revokeCalls.length}`)
  assert.match(code, /clearHomeDraft\(\)[\s\S]*URL\.revokeObjectURL\(att\.previewUrl\)/)
  assert.match(code, /HERO_CYCLES[\s\S]*VIDEO_HOLD/)
  assert.match(code, /homeSendGate/)
  assert.match(code, /readHomeDraft/)
})

/* ------------------------------------------------------------------ */
/* 5. Markdown Image CLS Reservation                                   */
/* ------------------------------------------------------------------ */

test('markdown.css：.md-img-wrap 预留最小高度与底色，.md-inline-img 保持原比例不拉伸', () => {
  const css = readRel('src/features/chat/styles/components/markdown.css')
  assert.match(css, /\.md-img-wrap\s*\{[\s\S]*min-height:\s*120px;[\s\S]*background:\s*var\(--hole\);/)
  assert.match(css, /\.md-inline-img\s*\{[\s\S]*max-width:\s*100%;[\s\S]*height:\s*auto;[\s\S]*object-fit:\s*contain;/)
})

/* ------------------------------------------------------------------ */
/* 6. Route-Level React.lazy Splitting                                 */
/* ------------------------------------------------------------------ */

test('App.tsx：二级视图通过 lazyView 按需加载并支持局部重试，并保留 P1-C 与 Stage 3 契约', () => {
  const code = readRel('src/app/App.tsx')
  for (const name of ['Workflow', 'Assets', 'RefLibrary', 'FxLibrary', 'SettingsScreen', 'ProjectsHome', 'Bots', 'Workbench', 'RenderDelivery']) {
    assert.match(code, new RegExp(`const ${name} = lazyView\\([^\n]*import\\(`), `${name} 应通过 React.lazy 按需加载`)
    assert.doesNotMatch(code, new RegExp(`^import\\s*\\{[^}]*\\b${name}\\b`, 'm'), `${name} 不应静态 eager 导入`)
  }
  const helper = readRel('src/shared/components/lazyView.tsx')
  assert.match(helper, /lazy\(read\)/)
  assert.match(helper, /<ErrorBoundary[\s\S]*<Suspense\b/)
  assert.match(code, /CreationGate/)
  assert.match(code, /startBlankCreation/)
  assert.match(code, /locationRef/)
  assert.match(code, /isTrustedNavMessage/)
})

/* ------------------------------------------------------------------ */
/* 7. Engineering Cleanup                                              */
/* ------------------------------------------------------------------ */

test('工程清理：AssetsHeader.tsx 已删除，脚本无硬编码个人绝对路径', () => {
  assert.equal(existsRel('src/features/assets/components/AssetsHeader.tsx'), false, '无用的 AssetsHeader.tsx 必须已删除')

  const forbidden = [/\/home\/[a-zA-Z0-9._-]+\//, /\/Users\/[a-zA-Z0-9._-]+\//, /[A-Za-z]:\\\\/, /lufering/i]
  for (const rel of ['scripts/shot-harness-popup.mjs', 'scripts/api-contract-check.ts']) {
    const content = readRel(rel)
    for (const pat of forbidden) {
      assert.doesNotMatch(content, pat, `${rel} 不得包含硬编码个人路径 (${pat})`)
    }
  }
})
