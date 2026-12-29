import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { startViteForModules } from './support/fake-studio.mjs'

const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
const shared = read('styles/menu-select.css')
const topbar = read('features/workbench/styles/workbench-topbar.css')

// Portal 在服务端不挂载。先核对传给 Radix 的实际类名，浏览器回归再测弹出后的尺寸。
test('图标触发的菜单按内容定宽，字段型下拉保留触发器最小宽度', async t => {
  const server = await startViteForModules()
  t.after(() => server.close())
  const { DropdownMenuContent } = await server.ssrLoadModule('/src/shared/ui/dropdown-menu.tsx')
  const classes = className => DropdownMenuContent({ className }).props.children.props.className.split(' ')
  const base = classes('fm-menu')
  for (const token of ['w-auto', 'min-w-[180px]', 'max-w-[min(320px,calc(100vw-16px))]']) assert.ok(base.includes(token), token)
  assert.ok(base.every(token => !token.includes('trigger-width')))
  assert.ok(!classes('min-w-[172px]').includes('min-w-[180px]'), '自定义最小宽度仍优先')
  assert.match(read('shared/components/MenuSelect.tsx'), /field \? 'fm-menu fm-menu-field/)
  assert.match(shared, /\.fm-menu\.fm-menu-field\s*\{\s*min-width: max\(176px, var\(--radix-dropdown-menu-trigger-width\)\)/)
})

test('普通菜单项单行等距，只有单选和复选项保留勾号位', () => {
  const item = shared.match(/\.fm-menu \.fm-menu-item\s*\{([^}]+)\}/)[1]
  for (const rule of ['min-height: 32px', 'padding: 0 10px', 'white-space: nowrap']) assert.ok(item.includes(rule), rule)
  assert.match(shared, /\.fm-menu-item:is\(\[data-slot='dropdown-menu-radio-item'\], \[data-slot='dropdown-menu-checkbox-item'\]\)\s*\{\s*padding-right: 30px/)
  assert.match(shared, /\.fm-menu-text\s*\{[^}]*min-width: 0;[^}]*text-overflow: ellipsis/)
})

test('成员菜单只省略项目名，删除和分隔线一起受 saved 控制', () => {
  const bots = read('features/bots/Bots.tsx')
  const css = read('features/bots/styles/bots.css')
  assert.match(bots, /className="fm-menu bt-member-menu"/)
  assert.match(css, /\.bt-member-menu\s*\{[^}]*min-width: 212px;[^}]*max-width: min\(280px,/)
  assert.ok(bots.includes('title={`在「${projectName}」里的记录`}'))
  assert.ok(bots.includes('在「<span className="fm-menu-text">{projectName}</span>」里的记录'))
  assert.match(bots, /\{saved && <>\s*<DropdownMenuSeparator \/>\s*<DropdownMenuItem [^>]*variant="destructive"[^>]*onSelect=\{onDelete\}/)
})

test('工作台更多菜单按交付、创作、恢复、快捷键分组，说明位于标题下方', () => {
  const bar = read('features/workbench/components/WorkbenchTopBar.tsx')
  const more = bar.slice(bar.indexOf('<DropdownMenuContent'), bar.indexOf('</DropdownMenuContent>'))
  const groups = more.split('<DropdownMenuSeparator />')
  assert.deepEqual(groups.map(group => [...group.matchAll(/<MoreMenuLabel icon=\{(?:.*?\? )?SemIcons\.(\w+)/g)].map(m => m[1])), [
    ['download', 'film'], ['creations', 'edit', 'workflow'], ['undo', 'warning'], ['keyboard', 'gridView'],
  ])
  assert.match(bar, /<UiIcon icon=\{icon\} size="sm"[^>]*\/>\s*<span className="wb-topbar-menu-copy">\s*<span>\{label\}<\/span>\s*\{why && <small className="wb-topbar-menu-why">/)
  for (const reason of ['sceneEdit.reason', 'stepBack.reason', 'item.path', '工作稿需要先恢复']) assert.ok(more.includes(reason))
  assert.doesNotMatch(more, /text-muted-foreground/)
  assert.match(topbar, /\.wb-topbar-menu-copy\s*\{[^}]*flex-direction: column/)
  assert.match(topbar, /\.wb-topbar-menu-why\s*\{[^}]*white-space: normal;[^}]*-webkit-line-clamp: 2/)
})

test('版本清单和画面元素菜单保留原布局，不套用更多菜单的图标和标题列', () => {
  for (const name of ['TopBarVersionMenu', 'TopBarElements']) {
    const source = read('features/workbench/components/topbar/' + name + '.tsx')
    assert.match(source, /<DropdownMenuContent [^>]*className="wb-topbar-menu\b/)
    assert.doesNotMatch(source, /wb-topbar-more-menu|wb-topbar-menu-copy/)
  }
  assert.match(topbar, /\.wb-topbar-menu\s*\{[^}]*min-width: 240px/)
  assert.match(topbar, /\.wb-topbar-menu-item\s*\{[^}]*justify-content: space-between/)
})
