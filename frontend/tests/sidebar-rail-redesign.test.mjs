/**
 * MailX 风格 L 型一体外壳与左侧导航回归：
 * - ProjectThumb：确定性 6 组低饱和影棚色调 + 中英文首字提取（无封面一眼区分项目）
 * - AppShell / AppTitleBar / SidebarNav：40px 全宽顶栏（含中上侧 Agent 状态条与主题切换）、
 *   Ctrl/Cmd+B 折叠热键、侧栏顶部新建创作、反白高对比激活态、底部极简两行、16px 圆角 Island 主内容框
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, thumbMod

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  thumbMod = await server.ssrLoadModule('/src/shared/lib/projectVisual.ts')
})

after(async () => {
  await server?.close()
})

const readRel = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('ProjectThumb：提取中英文首字并确定性映射到 6 组色标', () => {
  assert.equal(thumbMod.projectMonogramOf('品牌故事微纪录片'), '品')
  assert.equal(thumbMod.projectMonogramOf('  FengMotion Demo '), 'FE')
  assert.equal(thumbMod.projectMonogramOf(''), '')

  const toneA = thumbMod.projectToneOf('prj-alpha')
  assert.equal(toneA, thumbMod.projectToneOf('prj-alpha'))
  assert.ok(toneA >= 0 && toneA < 6)
})

test('AppShell & AppTitleBar & DynamicIsland & SidebarNav：L 型一体外壳、顶栏灵动岛机器人与右上角关注入口', () => {
  const shell = readRel('src/app/AppShell.tsx')
  const titlebar = readRel('src/app/AppTitleBar.tsx')
  const island = readRel('src/app/DynamicIsland.tsx')
  const home = readRel('src/features/home/Home.tsx')
  const nav = readRel('src/app/SidebarNav.tsx')
  const css = readRel('src/app/styles/nav-tree.css')
  const brand = readRel('src/styles/brand.css')

  assert.match(shell, /className="fm-shell-root"/)
  assert.match(shell, /className="fm-shell-body"/)
  assert.match(shell, /className="hm-sheet-viewport"\s+data-slot="island"/)
  assert.match(shell, /className="hm-sidebar-brand-row"/)
  assert.match(shell, /className="hm-rail-toggle"/)
  assert.match(shell, /className="hm-rail-brand-expand"/)
  assert.match(shell, /className="hm-rail-compose"/)
  assert.match(shell, /key === 'b'[\s\S]*onToggleNav\(\)/)
  assert.match(titlebar, /className="fm-titlebar"/)
  assert.match(titlebar, /className="fm-traffic-lights"/)
  assert.match(titlebar, /<DynamicIsland/)
  assert.match(titlebar, /className="fm-tb-social"/)
  assert.match(titlebar, /https:\/\/github\.com\/LuFering\/FengMotion/)
  assert.doesNotMatch(home, /className="hf-social"/)
  assert.match(island, /className="fm-agent-bar-shell fm-island-anchor"/)
  assert.match(island, /<EyeTracker/)
  assert.match(island, /fm-island-eq/)
  assert.match(island, /HintTooltip/)
  assert.doesNotMatch(island, /\btitle=/)
  assert.doesNotMatch(titlebar, /\btitle=/)
  assert.match(titlebar, /className="fm-tb-icon-btn fm-tb-theme-btn"/)
  assert.doesNotMatch(titlebar, /DropdownMenu/)
  assert.match(nav, /className="hm-rail-footer-btn hm-rail-settings-btn"/)
  assert.match(nav, /HintTooltip/)
  assert.doesNotMatch(nav, /\btitle=/)
  assert.doesNotMatch(nav, /hm-rail-avatar/)
  assert.match(brand, /--fm-canvas:/)
  assert.match(brand, /--fm-island:/)
  assert.match(brand, /--fm-nav-active-bg:/)
  assert.match(css, /\.hm-sheet-viewport\s*\{[\s\S]*border-radius:\s*16px;/)

  // 防止居中灵动岛容器全宽覆盖左右窗口控制栏的 no-drag 命中区域
  const titlebarCss = readRel('src/app/styles/title-bar.css')
  assert.doesNotMatch(titlebarCss, /\.fm-tb-center\s*\{[^}]*inset:\s*0\s*;/)
  assert.match(titlebarCss, /\.fm-tb-center\s*\{[^}]*width:\s*fit-content;/)
  assert.match(titlebarCss, /\.fm-tb-leading[\s\S]*?z-index:\s*4;/)
  assert.match(titlebarCss, /\.fm-tb-leading[\s\S]*?no-drag/)
})
