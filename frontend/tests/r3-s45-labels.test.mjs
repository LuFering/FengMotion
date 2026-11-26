import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R3 S4/S5：规划中入口口径、检查器执行说明、hook 依赖补全。纯函数 + 源码断言，不发网络请求。 */

const root = fileURLToPath(new URL('..', import.meta.url))
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

let server, cap
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  cap = await server.ssrLoadModule('/src/features/workflow/services/workflowCapabilities.ts')
})
after(async () => { await server?.close() })

test('制作与渲染：关联项目时执行说明压成一句短话', () => {
  const c = cap.nodeCapability('create', { path: 'prompt-first', projectId: 'p1' })
  assert.equal(c.execution, 'agent')
  assert.equal(c.detail, '调用 Agent 修改并渲染，每次出一个新版本')
  /* 原文「调用 Agent 修改项目并渲染，每次生成一个新版本」26 个字符，压短后不得回长 */
  assert.ok(c.detail.length < 26, `执行说明没有变短：${c.detail.length} 字符`)
})

test('设置：插件 / 实验室标「规划中」，创作与预览标「暂未生效」，不再出现「尚未接入」', () => {
  const s = src('features/settings/SettingsScreen.tsx')
  assert.match(s, /id: 'creation'[^}]*pending: '暂未生效'/)
  assert.match(s, /id: 'plugins'[^}]*pending: '规划中'/)
  assert.match(s, /id: 'lab'[^}]*pending: '规划中'/)
  assert.ok(!s.includes('尚未接入'), 'SettingsScreen 仍含「尚未接入」')
  /* 按钮自己带状态，读屏能读到「插件（规划中）」 */
  assert.match(s, /aria-label=\{s\.pending \? `\$\{s\.label\}（\$\{s\.pending\}）`/)
})

test('检查器：删除带危险色类名，删除与关闭之间有分隔，关闭仍在最右', () => {
  const s = src('features/workflow/components/editor/EditorInspectorPanel.tsx')
  const del = s.indexOf('className="wfe-insp-del"')
  const sep = s.indexOf('className="wfe-insp-sep"')
  const close = s.indexOf('aria-label="关闭检查器"')
  assert.ok(del > 0 && sep > del && close > sep, '顺序应为 删除 → 分隔 → 关闭')
})

test('hook 依赖：restoreSnapshot 列入 mapNodes，useBrowseList 列入 videoOrder / segmentByIdMap', () => {
  const h = src('features/workflow/hooks/editor/useEditorHistory.ts')
  assert.match(h, /\}, \[mapNodes, setWorkflow, setName, setNodes, setEdges, setDirty, setHistoryVersion\]\)/)
  const e = src('features/workflow/WorkflowEditor.tsx')
  assert.match(e, /^function mapNodes\(/m, 'mapNodes 应为模块级函数（引用稳定）')
  const b = src('features/reference/hooks/useBrowseList.ts')
  assert.match(b, /videoOrder, segmentByIdMap\]\)/)
})
