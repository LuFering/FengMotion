import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { startViteForModules } from './support/fake-studio.mjs'

let server, api
before(async () => {
  server = await startViteForModules()
  api = await server.ssrLoadModule('/src/api/index.ts')
})
after(async () => { api?.installStudioHttpApi(null); await server?.close() })
const item = { approvalId: 'vote', projectId: 'p', sessionId: 's', requestId: 'r', title: '执行命令',
  kind: 'command', summary: '检查文件', command: 'ls src', paths: [] }

test('旧草稿迁移、显式规划与五档能力降级', async () => {
  const { selectedPermission, resolveSendPlanFromDraft } = await server.ssrLoadModule('/src/features/chat/model/sendPlan.ts')
  const { supportedPermissions, permissionOptions } = await server.ssrLoadModule('/src/features/harness/model/harnesses.ts')
  assert.equal(selectedPermission({ intentAction: 'query' }, 'auto'), 'plan')
  assert.equal(selectedPermission({ intentAction: 'modify' }, 'approval_required'), 'approval_required')
  assert.equal(selectedPermission({ targetSnapshot: { intentAction: 'query' }, permissionMode: 'full_access' }, 'auto'), 'plan')
  assert.equal(resolveSendPlanFromDraft({ intentAction: 'modify', permissionMode: 'plan' }).kind, 'ask')
  const permissionModes = permissionOptions.map(mode => mode.value)
  assert.equal(new Set(permissionModes).size, 5)
  assert.deepEqual(supportedPermissions({ permissionModes, interactiveApproval: true }), permissionModes)
  assert.deepEqual(supportedPermissions({ permissionModes, interactiveApproval: false }), ['plan', 'full_access'])
  assert.deepEqual(supportedPermissions({ readOnlyPlan: false }), ['full_access'])
  assert.deepEqual(supportedPermissions({ readOnlyPlan: true }), ['plan', 'full_access'])
})

test('只有审批的进度快照可恢复，增量保留，同步表决或结束后清除', async () => {
  const { applyProgressStreamEvent: apply } = await server.ssrLoadModule('/src/features/chat/services/creationTurnsStore.ts')
  const restore = { type: 'snapshot', snapshot: { requestId: 'r', text: '', pendingApprovals: [item] } }
  const first = apply(undefined, restore)
  assert.deepEqual(first.pendingApprovals, [item])
  const next = apply(first, { type: 'thinking', requestId: 'r', delta: '观察' })
  assert.deepEqual(next.pendingApprovals, [item])
  assert.equal(apply(next, restore).pendingApprovals.length, 1)
  assert.equal(apply(next, { type: 'done', requestId: 'r' }).pendingApprovals.length, 0)
  assert.equal(apply(next, { type: 'snapshot', snapshot: { requestId: 'r', text: '', pendingApprovals: [] } }), null)
  assert.equal(apply(next, { type: 'snapshot', snapshot: { requestId: 'other', pendingApprovals: [item] } }), null)
})

test('审批卡展示命令及三个动作，仅拒绝时提交原因', async () => {
  const { TurnApprovals } = await server.ssrLoadModule('/src/features/chat/components/conversation/ApprovalCard.tsx')
  const { submitApproval } = await server.ssrLoadModule('/src/features/creation/services/creationClient.ts')
  const html = renderToStaticMarkup(createElement(TurnApprovals, { pending: [item] }))
  for (const text of ['ls src', '允许本次', '本轮同类允许', '拒绝原因（可选）', '拒绝']) assert.ok(html.includes(text))
  const votes = []
  api.installStudioHttpApi({ http: { post: async (url, vote) => {
    assert.equal(url, '/projects/p/creation-jobs/r/approvals/vote')
    votes.push(vote)
  } } })
  for (const decision of ['allow_once', 'allow_session', 'deny']) await submitApproval(item, decision, ' 暂停 ')
  assert.deepEqual(votes, [{ decision: 'allow_once' }, { decision: 'allow_session' }, { decision: 'deny', reason: '暂停' }])
})

test('灵动岛优先展示其他项目审批，保留准确的项目、会话与卡片身份', async () => {
  const { withApprovals, mainActivities } = await server.ssrLoadModule('/src/app/islandFeed.ts')
  const existing = [{ status: 'running', projectId: 'other', requestId: 'r' }, { status: 'running', projectId: 'p', requestId: 'r' }]
  const activities = mainActivities(withApprovals(existing, [item]))
  assert.equal(activities.length, 2)
  assert.equal(activities[0].stage, '等待审批')
  assert.equal(activities[0].approvalId, item.approvalId)
  assert.equal(activities[0].sessionId, item.sessionId)
  assert.equal(activities[1].projectId, 'other')
  assert.equal(withApprovals(existing, []), existing)
})
