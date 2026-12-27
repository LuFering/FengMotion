/**
 * Phase 4 · Stage 4-A：P1 离开守卫、隐藏项批量删除披露、输入法守卫、1 Hz live region 噪音、200% 缩放回流。
 *
 * 对应缺陷编号：#03（场景编辑器未保存离开）、#18（GitHub 导入中途关闭）、#22（批量删除含被筛选藏住的项）、
 * #28（输入法组合中误触 Escape / Enter）。纯函数实际执行；组件行为用源码断言（不发网络、不起浏览器）。
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

let server, assetActions, importPanel
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  assetActions = await server.ssrLoadModule('/src/features/assets/hooks/useAssetActions.ts')
  importPanel = await server.ssrLoadModule('/src/features/workflow/components/import/importDisplay.ts')
})
after(async () => { await server?.close() })

/* ------------------------------------------------------------------ */
/* #22 批量选择里的隐藏项                                                */
/* ------------------------------------------------------------------ */

const ids = (...xs) => new Set(xs)

test('#22 summarizeBatchSelection：全部可见 → hiddenCount 为 0，visibleSelected 保持选择顺序', () => {
  const r = assetActions.summarizeBatchSelection(ids('a', 'b', 'c'), ids('a', 'b', 'c', 'd'))
  assert.deepEqual(r, { total: 3, visibleCount: 3, hiddenCount: 0, visibleSelected: ['a', 'b', 'c'] })
})

test('#22 summarizeBatchSelection：部分被筛选藏住 → 数量如实分开', () => {
  const r = assetActions.summarizeBatchSelection(ids('a', 'b', 'c', 'd', 'e'), ids('a', 'c', 'x'))
  assert.equal(r.total, 5)
  assert.equal(r.visibleCount, 2)
  assert.equal(r.hiddenCount, 3)
  assert.deepEqual(r.visibleSelected, ['a', 'c'], 'visibleSelected 只含当前可见的，供「仅删除可见项」使用')
})

test('#22 summarizeBatchSelection：全部被藏住 → 仍然算出 total，不能当成「没选」', () => {
  const r = assetActions.summarizeBatchSelection(ids('a', 'b'), ids('z'))
  assert.equal(r.total, 2)
  assert.equal(r.visibleCount, 0)
  assert.equal(r.hiddenCount, 2)
  assert.deepEqual(r.visibleSelected, [])
  assert.equal(assetActions.summarizeBatchSelection(new Set(), new Set()).total, 0, '空选择不报错')
})

test('#22 删除范围同时排除被引用、缺少状态的素材，独立保留当前页范围', () => {
  const assets = ['a', 'b', 'c', 'd'].map(id => ({ id, refs: ['b', 'd'].includes(id) ? [{}] : [] }))
  const plan = assetActions.planAssetDeletion(ids('a', 'b', 'c', 'd', 'unknown'), ids('a', 'b'), assets)
  assert.equal(plan.hiddenCount, 3)
  assert.deepEqual(plan.referenced.map(a => a.id), ['b', 'd'])
  assert.equal(plan.unknown, 1)
  assert.deepEqual(plan.all, ['a', 'c'])
  assert.deepEqual(plan.onPage, ['a'])
  assert.deepEqual(assetActions.planAssetDeletion(ids('b', 'd'), ids('b'), assets).all, [])
})

test('#22 Assets 批量删除披露隐藏范围，两个按钮分别使用本页与全部可删除项', () => {
  const s = src('features/assets/Assets.tsx')
  assert.match(s, /planAssetDeletion\(selected, new Set\(visible\.map/)
  assert.match(s, /其中 \$\{batch\.hiddenCount\} 项不在当前页或已被筛选隐藏/)
  assert.match(s, /仅删除本页的 \$\{batch\.onPage\.length\} 项/)
  assert.match(s, /doDelete\(batch\.onPage\)/)
  assert.match(s, /doDelete\(batch\.all\)/)
  assert.match(s, /确认删除全部 \$\{batch\.total\} 项/)
})

/* ------------------------------------------------------------------ */
/* 设置弹窗：焦点陷阱 / inert / Esc                                                     */
/* ------------------------------------------------------------------ */

test('设置：对话框声明 aria-modal，打开期间 #root 设 inert + aria-hidden，关闭时清理', () => {
  const s = src('features/settings/SettingsScreen.tsx')
  assert.match(s, /role="dialog" aria-modal="true" aria-label="设置"/)
  assert.match(s, /root\.inert = true/)
  assert.match(s, /setAttribute\('aria-hidden', 'true'\)/, '旧内核无 inert 时用 aria-hidden 兜底')
  assert.match(s, /root\.inert = false/)
  assert.match(s, /removeAttribute\('aria-hidden'\)/, '关闭 / 卸载必须清理，否则整页背景永久不可交互')
  assert.ok(s.indexOf('root.inert = false') > s.indexOf('root.inert = true'), '清理在设置之后的 cleanup 里')
})

test('设置：Tab / Shift+Tab 困在容器内，打开时把焦点送进去，关闭时归还', () => {
  const s = src('features/settings/SettingsScreen.tsx')
  assert.match(s, /if \(e\.key === 'Tab'\)/)
  assert.match(s, /e\.shiftKey && active === first/, 'Shift+Tab 在首元素时绕到尾部')
  assert.match(s, /!e\.shiftKey && active === last/, 'Tab 在尾元素时绕到头部')
  assert.match(s, /dialogRef\.current\?\.querySelector<HTMLElement>\('\.set-nav-item\[data-on\]'\)\?\.focus\(\)/, '初始焦点落在当前分区')
  assert.match(s, /if \(origin\?\.isConnected\) origin\.focus\(\)/, '焦点归还给打开前的元素')
})

test('设置：Esc 尊重输入法组合与嵌套弹层，不误关', () => {
  const s = src('features/settings/SettingsScreen.tsx')
  assert.match(s, /e\.isComposing \|\| e\.keyCode === 229/, '组合中的 Esc 不关弹窗')
  assert.match(s, /\[data-radix-popper-content-wrapper\]/, 'Radix 下拉 / 选择器开着时先交给它')
})

/* ------------------------------------------------------------------ */
/* #03 场景编辑器未保存离开                                              */
/* ------------------------------------------------------------------ */

test('#03 场景编辑器：dirty 期间注册 beforeunload，干净时不打扰', () => {
  const s = src('features/scene-editor/SceneEditorWorkspace.tsx')
  assert.match(s, /if \(!leaveDirty\) return\n\s+const onBeforeUnload/, '只在 dirty 时注册')
  assert.match(s, /window\.addEventListener\('beforeunload', onBeforeUnload\)/)
  assert.match(s, /window\.removeEventListener\('beforeunload', onBeforeUnload\)/, '干净后必须解绑')
  assert.match(s, /\}, \[leaveDirty\]\)/)
})

test('#03 场景编辑器：返回按钮先内联确认，JSON 草稿未应用也算未保存', () => {
  const s = src('features/scene-editor/SceneEditorWorkspace.tsx')
  assert.match(s, /当前有未保存的场景修改，确定离开吗？/)
  assert.match(s, /role="alertdialog" aria-label="离开确认"/)
  assert.match(s, /onRequestClose=\{requestLeave\}/, '返回按钮走 requestLeave，不再直接 requestClose')
  assert.match(s, /const leaveDirty = dirty \|\| jsonPending/, 'JSON 草稿脏态并入离开判断')
  assert.match(s, /if \(leaveDirty && !confirmLeave\) \{\s+setConfirmLeave\(true\)\s+return/, '第一次点击只弹确认，不离开')
})

/* ------------------------------------------------------------------ */
/* #18 GitHub 导入中途关闭                                               */
/* ------------------------------------------------------------------ */

test('#18 importLeaveRisk：生成中 / 草稿审阅未保存才算风险，已启用预设与清点页不算', () => {
  const { importLeaveRisk } = importPanel
  assert.equal(importLeaveRisk({ kind: 'import' }, false, false), false, '填地址页、空闲：直接关')
  assert.equal(importLeaveRisk({ kind: 'package', id: 'p' }, false, false), false, '清点页、空闲：直接关')
  assert.equal(importLeaveRisk({ kind: 'package', id: 'p' }, true, false), true, '正在生成预设草稿')
  assert.equal(importLeaveRisk({ kind: 'import' }, true, false), true, '正在下载清点')
  assert.equal(importLeaveRisk({ kind: 'preset', id: 'x' }, false, true), true, '草稿审阅有未保存修改')
  assert.equal(importLeaveRisk({ kind: 'preset', id: 'x' }, false, false), false, '已启用预设：审阅不会丢东西')
})

test('#18 GithubImportPanel：Esc / 遮罩 / 关闭按钮统一走 requestClose，有风险时内联确认', () => {
  const s = src('features/workflow/components/import/GithubImportPanel.tsx')
  assert.match(s, /const requestClose = useCallback\(\(\) => \{\s+if \(leaveRisk\) \{ setConfirmClose\(true\); return \}\s+onClose\(\)/)
  assert.match(s, /导入或配置尚未完成，确认放弃并关闭？/)
  assert.match(s, /role="alertdialog" aria-label="关闭确认"/)
  assert.match(s, /确认关闭/, '确认放弃并关闭')
  assert.match(s, /继续编辑/, '留在面板')
  assert.match(s, /onMouseDown=\{\(e\) => \{ if \(e\.target === e\.currentTarget\) requestClose\(\) \}\}/, '遮罩点击走 requestClose')
  assert.match(s, /aria-label="关闭" onClick=\{requestClose\}/, '关闭按钮走 requestClose')
  assert.match(s, /if \(e\.isComposing \|\| e\.keyCode === 229\) return/, '组合中的 Esc 不关面板')
  assert.match(s, /onBusyChange=\{onAddressBusy\}/, '地址步下载中上报 busy')
  assert.match(s, /onStateChange=\{onReviewState\}/, '审阅步草稿脏态 / 保存中上报')
  assert.match(src('features/workflow/components/import/PresetReview.tsx'), /onStateChange\?\.\(\{ dirty, busy: busy !== null \}\)/)
  assert.match(src('features/workflow/components/import/ImportAddressStep.tsx'), /onBusyChange\?\.\(importing !== null\)/)
})

/* ------------------------------------------------------------------ */
/* #28 SearchField 输入法守卫                                             */
/* ------------------------------------------------------------------ */

test('#28 SearchField：组合中的 Escape / Enter 不清空、不提交', () => {
  const s = src('shared/components/SearchField.tsx')
  assert.match(s, /const composing = e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\n\s+if \(composing\) return/, 'IME 判定在所有键处理之前')
  const guardAt = s.indexOf('if (composing) return')
  const escapeAt = s.indexOf("if (e.key === 'Escape' && value)")
  const enterAt = s.indexOf("e.key === 'Enter' || e.key === 'ArrowDown'")
  const resultAt = s.indexOf('firstResult(e.currentTarget)')
  assert.ok(guardAt > 0 && guardAt < escapeAt && guardAt < enterAt && enterAt < resultAt, '守卫必须先于 Escape 清空与 Enter / ↓ 定位结果')
})

/* ------------------------------------------------------------------ */
/* 1 Hz 计时器移出 live region                                            */
/* ------------------------------------------------------------------ */

test('MonitorStatusLine：live region 只包状态文字，计时器 aria-hidden 且在 live region 之外', () => {
  const s = src('features/workbench/components/stage/MonitorStatusLine.tsx')
  assert.ok(!/className="fw-mon-status"[^>]*\n?\s*role=/.test(s), '外层容器不再整体标 role=status/alert')
  const live = s.indexOf('className="fw-mon-status-live"')
  const liveEnd = s.indexOf('</span>', s.indexOf('fw-mon-status-detail'))
  const timer = s.indexOf('data-testid="monitor-status-elapsed"')
  assert.ok(live > 0, '有独立的 live region 包裹状态文字')
  assert.ok(timer > liveEnd, '计时器渲染在 live region 闭合之后')
  assert.match(s, /fw-mon-status-time num" aria-hidden="true"/, '计时器对读屏隐藏')
  assert.match(s, /role=\{status\.kind === 'failed' \? 'alert' : 'status'\} aria-live=\{status\.kind === 'failed' \? 'assertive' : 'polite'\}/)
})

test('LiveRunStatus：计时不进 ThinkingIndicator 的 role="status"，单独 aria-hidden 渲染', () => {
  const s = src('features/chat/components/conversation/LiveRunStatus.tsx')
  const ti = s.slice(s.indexOf('<ThinkingIndicator'), s.indexOf('/>', s.indexOf('<ThinkingIndicator')))
  assert.ok(!/\belapsed=/.test(ti), 'ThinkingIndicator 不再接收 elapsed（其容器是 live region）')
  assert.match(s, /className="ti-elapsed" aria-hidden="true" data-testid="live-run-elapsed"/)
})

/* ------------------------------------------------------------------ */
/* 200% 缩放回流                                                          */
/* ------------------------------------------------------------------ */

test('DialogContent：高度封顶在视口内并在弹窗内滚动', () => {
  const s = src('shared/ui/dialog.tsx')
  assert.match(s, /max-h-\[calc\(100dvh-2rem\)\] overflow-y-auto/)
})

test('ResourcePicker：弹性高度 + min-h-0 滚动区，底部输入框与操作可达', () => {
  const s = src('features/workbench/components/ResourcePicker.tsx')
  assert.match(s, /<DialogContent className="wb-resource-picker max-w-2xl max-h-\[calc\(100dvh-2rem\)\] overflow-hidden flex flex-col"/)
  assert.match(s, /<Tabs value=\{kind\} onValueChange=\{[^}]*\}[^>]*className="min-h-0 flex-1 flex flex-col">/)
  assert.ok((s.match(/<ScrollArea className="min-h-0 flex-1 max-h-(64|40)">/g) ?? []).length === 4, '四个列表区都改为 min-h-0 flex-1')
  assert.ok(!/ScrollArea className="h-(64|40)"/.test(s), '不再用固定高度')
})
