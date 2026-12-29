import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync, existsSync } from 'node:fs'
import { startViteForModules } from './support/fake-studio.mjs'

/* R5-F1 工作台右栏：执行日志的数据整理、工具记录路径剥前缀、页签与组件结构。 */
let server, rec, td
before(async () => {
  server = await startViteForModules()
  rec = await server.ssrLoadModule('/src/features/workbench/components/console/consoleRecords.ts')
  td = await server.ssrLoadModule('/src/features/chat/components/toolDisplay.tsx')
})
after(async () => { await server?.close() })
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

const MD = `# 用户纠正（追加）

## 记录

（暂无）

## 2026-11-26T13:55:43+08:00

<!-- fengmotion-request:req-b:abc -->
- 用户原话：第二个方块弹入时加一个轻微旋转。

## 2026-11-26T14:01:54+08:00

<!-- fengmotion-request:req-c:def -->
- 用户原话：修改时间段：第 2.063 秒 至 第 2.113 秒。
用户对这几秒的要求：文字改成深青色。

用户原话：这一段里的文字改成深青色。
`

test('corrections.md：按 requestId 取用户原话，包装提示里的第一处「用户原话」不用', () => {
  const out = rec.parseCorrections(MD)
  assert.equal(out.length, 2)
  assert.deepEqual(out.map((c) => c.requestId), ['req-b', 'req-c'])
  assert.equal(out[1].text, '这一段里的文字改成深青色。')
})

test('corrections.md：支持多行用户原话，并在下一元数据标记处截断', () => {
  const multi = `# 用户纠正（追加）

## 2026-11-26T15:00:00+08:00

<!-- fengmotion-request:req-m1:aaa -->
- 用户原话：请做两处修改：
- 片头标题加大一号
- 结尾保持淡出 1 秒
- 影响范围：片头与片尾
- 是否已落实到 decisions：是

## 2026-11-26T15:05:00+08:00

<!-- fengmotion-request:req-m2:bbb -->
- 用户原话：修改时间段：第 1.000 秒 至 第 3.000 秒。

用户原话：第一行：字色改深蓝
第二行：入场放慢 20%
`
  const out = rec.parseCorrections(multi)
  assert.equal(out.length, 2)
  assert.equal(out[0].requestId, 'req-m1')
  assert.equal(out[0].text, '请做两处修改：\n- 片头标题加大一号\n- 结尾保持淡出 1 秒')
  assert.equal(out[1].requestId, 'req-m2')
  assert.equal(out[1].text, '第一行：字色改深蓝\n第二行：入场放慢 20%')
})

test('记录：创作任务 + 出片任务合并、按时间倒序，只陈述状态与产出版本', () => {
  const creation = [
    { requestId: 'req-b', state: 'rendered', result: { version: 2, reply: '已加旋转' }, createdAt: '2026-11-26T05:55:00Z' },
    { requestId: 'req-c', state: 'edited', result: { version: null }, createdAt: '2026-11-26T06:01:00Z' },
    { requestId: 'req-x', state: 'failed', error: 'Agent 超时', result: null, createdAt: '2026-11-26T05:00:00Z' },
    { requestId: 'req-s', state: 'cancelled', error: '制作已取消，已写入的工程更改仍保留', result: null, createdAt: '2026-11-26T04:00:00Z' },
  ]
  const renders = [{ requestId: 'r1', state: 'rendered', result: { version: 3 }, createdAt: '2026-11-26T06:14:00Z' }]
  const items = rec.buildRecords(creation, renders, rec.parseCorrections(MD))
  assert.deepEqual(items.map((i) => i.id), ['render:r1', 'creation:req-c', 'creation:req-b', 'creation:req-x', 'creation:req-s'])
  assert.equal(items[0].title, '出片')
  assert.equal(items[0].version, 3)
  assert.equal(items[0].durationMs, null, '创作任务后端没有结束时间，不编造耗时')
  assert.equal(items[0].review, undefined, '记录页不再挂审阅状态')
  assert.equal(items[1].title, '这一段里的文字改成深青色。')
  assert.equal(items[1].version, null)
  assert.equal(items[2].status.label, '已出片')
  assert.equal(items[2].version, 2)
  assert.equal(items[3].title, '一轮修改')
  assert.equal(items[3].detail, 'Agent 超时')
  assert.equal(items[4].detail, null, '已停止不挂「已写入的工程更改仍保留」')
})

test('工具记录：剥掉工作稿临时目录前缀，只留工程内相对路径', () => {
  const args = JSON.stringify({ file_path: 'sandbox/fengmotion-scene-edit-1795673685457/src/Scene.tsx' })
  assert.equal(td.shortArgs(args), 'src/Scene.tsx')
  assert.equal(td.toolChips(args)[0].title, 'src/Scene.tsx')
  assert.equal(td.shortArgs(JSON.stringify({ command: 'cat sandbox/fengmotion-scene-edit-42/src/index.tsx | head' })), 'cat src/index.tsx | head')
  assert.equal(td.shortArgs(JSON.stringify({ file_path: 'src/a.tsx' })), 'src/a.tsx')
})

test('控制台页签为 对话 / 编排 / 文件 / 版本；项目菜单保留要求抽屉，旧面板已删除', () => {
  const chrome = src('features/workbench/components/ConsoleChrome.tsx')
  assert.match(chrome, /'对话'[\s\S]*'编排'[\s\S]*'文件'[\s\S]*'版本'/)
  assert.doesNotMatch(chrome, /控制台<|当前对话|'审阅'|'执行'|'要求'/)
  for (const f of ['TaskRecordPanel', 'BriefPanel', 'WorkbenchReviewDesk', 'BriefDetailWorkspace']) {
    assert.equal(existsSync(new URL(`../src/features/workbench/components/${f}.tsx`, import.meta.url)), false, f)
  }
  const wb = src('features/workbench/Workbench.tsx')
  assert.doesNotMatch(wb, /BriefDetailWorkspace/, '创作要求不再替换画面区')
  const records = src('features/workbench/hooks/rightpanel/useConsoleRecords.ts')
  assert.match(records, /render-jobs/)
  assert.match(records, /watchCreation/, '创作任务复用对话页同一份共享轮询')
  assert.match(records, /prompt\.original\.md/)
})

test('成片卡：工作台用 compact 一行条；独立对话页已移除', () => {
  const card = src('features/chat/components/RenderCard.tsx')
  assert.match(card, /variant\?: 'full' \| 'compact'/)
  assert.match(card, />播放此版<\/Button>/)
  assert.match(card, /对比上一版/)
  const thread = src('features/workbench/components/rightpanel/RightPanelThread.tsx')
  assert.match(thread, /variant="compact"/)
  assert.match(thread, /outcome=\{null\}/, '工作台不再挂共享组件里的大卡')
  assert.equal(existsSync(new URL('../src/features/chat/components/conversation/ConversationThread.tsx', import.meta.url)), false)
})


test('执行记录区分空列表和创作任务断连，重试恢复时保留同一批内容也能刷新状态', async () => {
  const api = await server.ssrLoadModule('/src/api/index.ts')
  const store = await server.ssrLoadModule('/src/features/chat/services/creationTurnsStore.ts')
  const projectId = 'record-retry'
  const job = { requestId: 'rendered-task', state: 'rendered', result: { version: 3 } }
  let offline = false
  api.installStudioHttpApi({ http: { get: async () => {
    if (offline) throw new Error('offline')
    return [job]
  } } })
  const updates = []
  const unsubscribe = store.watchCreation(projectId, null, () => updates.push(store.creationSnapshot(projectId)))
  try {
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(updates.at(-1).jobs.length, 1)
    offline = true
    store.refreshCreation(projectId)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(updates.at(-1).loadFailed, true)
    assert.equal(updates.at(-1).jobs[0].requestId, job.requestId)
    offline = false
    store.refreshCreation(projectId)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(updates.length, 3)
    assert.ok(!updates.at(-1).loadFailed)
  } finally {
    unsubscribe()
    api.installStudioHttpApi(null)
  }
})
