/**
 * 左侧导航栏针对性重构回归：
 * - ProjectThumb：确定性 6 组低饱和影棚色调 + 中英文首字提取（无封面一眼区分项目）
 * - AppShell / SidebarNav：搜索+新建合并动作行、Ctrl/Cmd+B 折叠热键、Studio Dock 三主题切换胶囊、去重黑圆头像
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
  thumbMod = await server.ssrLoadModule('/src/app/ProjectThumb.tsx')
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

test('AppShell & SidebarNav：合并顶部动作行、支持 Ctrl/Cmd+B、集成三主题 Studio Dock 且无重复头像钮', () => {
  const shell = readRel('src/app/AppShell.tsx')
  const nav = readRel('src/app/SidebarNav.tsx')
  const css = readRel('src/app/styles/nav-tree.css')

  assert.match(shell, /className="hm-rail-actions"/)
  assert.match(shell, /key === 'b'[\s\S]*onToggleNav\(\)/)
  assert.match(shell, /className="hm-rail-stage-dot"/)
  assert.match(nav, /className="hm-theme-seg"/)
  assert.match(nav, /className="hm-rail-theme-cycle"/)
  assert.doesNotMatch(nav, /hm-rail-avatar/)
  assert.match(css, /body\.studio-shell \.hm-theme-seg-btn\s*\{[\s\S]*font-size:\s*11\.5px;/)
})
