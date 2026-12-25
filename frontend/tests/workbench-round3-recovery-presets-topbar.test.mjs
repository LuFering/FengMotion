import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { startViteForModules, installBrowserGlobals } from './support/fake-studio.mjs'

installBrowserGlobals()
const read = (path) => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
let server, apiIndex, renderHook, dispatch

before(async () => {
  server = await startViteForModules()
  apiIndex = await server.ssrLoadModule('/src/api/index.ts')
  renderHook = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useProjectRender.ts')
  dispatch = await server.ssrLoadModule('/src/features/workbench/services/directorWorkflowDispatch.ts')
})

after(async () => {
  apiIndex?.installStudioHttpApi(null)
  await server?.close()
})

test('源码恢复弹窗通过居中 DialogContent 读取、确认并发送恢复请求', () => {
  const dialog = read('features/workbench/components/SourceRecoveryDialog.tsx')
  assert.match(dialog, /DialogContent className="wb-stepback wb-source-recovery"/)
  assert.ok(dialog.includes('readSourceRecovery(projectId)'))
  assert.ok(dialog.includes('recoverSource(projectId, {'))
  assert.ok(dialog.includes('recoveryId: selectedId'))
  assert.ok(dialog.includes('lockToken: status.lock?.token'))
  assert.ok(dialog.includes('onRecovered()'))
  assert.doesNotMatch(dialog, /SheetContent/)
})

test('预设工作流不固定 sourceIntegrationRevision，ApplyResult 包含 supportFilesCopied', async () => {
  const bindingSource = read('features/workflow/services/workflowProjectBinding.ts')
  assert.ok(bindingSource.includes('let sourceIntegrationRevision = snapshot.skillPresetId ? null'))
  assert.ok(bindingSource.includes('if (!snapshot.skillPresetId) sourceIntegrationRevision=integration.revision'))
  const preset = await server.ssrLoadModule('/src/api/skillPresets.ts')
  assert.match(read('api/skillPresets.ts'), /supportFilesCopied: number/)
  assert.equal(typeof preset.isPresetNotActiveError, 'function')
})

test('预设 ApplyResult 消费摘要并对归档错误给出精准提示', () => {
  const source = read('features/workflow/services/workflowProjectBinding.ts')
  assert.ok(source.includes('formatApplyPresetSummary('))
  assert.match(source, /applied.supportFilesCopied/)
  assert.match(source, /预设已归档，请重新启用或选择其他预设/)
  assert.ok(source.includes('isPresetNotActiveError(error)'))
})

test('技能工作流不可用与读取失败均阻断出片，沿用单一资格计算', () => {
  const source = read('features/workbench/Workbench.tsx')
  assert.ok(source.includes('workflowBinding?.available === false'))
  assert.ok(source.includes('无法确认技能步骤状态，请打开工作流页刷新'))
  assert.ok(source.includes('skillRenderBlockReason(skillWorkflow, workflowBinding)'))
  const reason = dispatch.skillRenderBlockReason({ workflowId: 'w', skillId: 's', integrationRevision: 4, canRender: false, renderReadyReason: '还差一步' }, { workflowId: 'w', skillId: 's', integrationRevision: 4 })
  assert.equal(reason, '还差一步')
})

test('技能成片登记先读取权威场景版本，顶栏空态入口与上版 disabled 原因常驻', () => {
  const workbench = read('features/workbench/Workbench.tsx')
  assert.ok(workbench.includes('const authoritative = await tasks.currentScene(projectId)'))
  assert.ok(!workbench.includes('register(path, currentSceneState?.version ?? 0)'))
  const source = read('features/workbench/components/WorkbenchTopBar.tsx')
  assert.ok(source.includes('disabled={!stepBack.allowed}'))
  assert.ok(source.includes('onOpenWorkflowPage || onOpenSourceRecovery || stepBack'))
  assert.match(source, /wb-topbar-menu-why/)
})

test('空态出片阻塞原因、死分镜徽章与编辑态导出目标一致', () => {
  const empty = read('features/workbench/components/MonitorStageEmpty.tsx')
  assert.match(empty, /const blockedNote = !running && renderBlocked/)
  const projectBar = read('features/workbench/components/WorkbenchProjectBar.tsx')
  assert.doesNotMatch(projectBar, /p\.totalClips > 0/)
  const exporting = read('features/workbench/hooks/stage/useWorkbenchExport.tsx')
  assert.ok(exporting.includes('const exportTarget = viewedFinal ?? deliverableLead'))
  assert.ok(exporting.includes('导出${exportLabel}'))
  assert.ok(exporting.includes('选中的历史整片'))
})

test('会话核对限制当前会话，恢复成功刷新场景、版本与工作稿', () => {
  const workbench = read('features/workbench/Workbench.tsx')
  assert.match(workbench, /stored.sessionId !== boundSessionId/)
  assert.ok(workbench.includes('onRecovered={() => {'))
  assert.ok(workbench.includes('void sceneVersions.refresh(true)'))
  assert.ok(workbench.includes("refreshCurrentScene('source-recovery')"))
  const hook = read('features/workbench/hooks/stage/useProjectRender.ts')
  assert.ok(hook.includes('recoveryRequiredState.sessionId === boundSessionId'))
  assert.ok(workbench.includes('realModifyErrorState.sessionId === boundSessionId'))
  assert.equal(renderHook.isSourceRecoveryRequired({ details: { rawCode: 'source_recovery_required' } }), true)
})
