import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startViteForModules } from './support/fake-studio.mjs'

test('专员按项目名册解析，失效委派或错位回执不得记作成功', async t => {
  const vite = await startViteForModules()
  t.after(() => vite.close())
  const { delegationMember, delegationText, delegationTitle, verifyDelegation } =
    await vite.ssrLoadModule('/src/features/bots/model/crewDelegation.ts')
  const roster = { members: [{ botId: 'subtitle', role: 'subtitle', name: '字幕专员' }] }
  const input = { botId: 'subtitle', text: '请核对字幕', trackId: 'main' }
  const reply = { projectId: 'p', sessionId: 's', requestId: 'r', taskId: 't', trackId: 'main',
    botId: 'subtitle', capability: 'subtitle.reflow.v1' }
  assert.match(delegationTitle(roster, input), /字幕专员/)
  assert.throws(() => delegationMember(roster, 'unknown'), /名册已变化/)
  assert.equal(verifyDelegation(reply, 'p', input), reply)
  for (const key of ['projectId', 'trackId', 'botId', 'capability']) {
    assert.throws(() => verifyDelegation({ ...reply, [key]: 'other' }, 'p', input), /回执/)
  }
  assert.throws(() => verifyDelegation(reply, 'p', { ...input, previousTaskId: 'previous' }), /回执/)
  const instruction = '使用短句'
  assert.match(delegationText('subtitle', input, instruction, true), /使用短句/)
  assert.match(delegationText('polish', input, instruction), /使用短句/)
  assert.equal(delegationText('review', input, instruction, true), input.text)
  assert.equal(delegationText('environment', input, '截图', true), input.text)
  assert.equal(delegationText('environment', { ...input, scout: { mode: 'index' } }, instruction), input.text)
  assert.match(delegationText('environment', { ...input, scout: { mode: 'advisory' } }, instruction), /使用短句/)
  assert.throws(() => delegationText('script', input, '文'.repeat(8000)), /8000/)
})

test('轨道委托取授权、Harness 和对象绑定的最小权限，直接人工采用始终需确认', async t => {
  const vite = await startViteForModules()
  t.after(() => vite.close())
  const { delegationCeiling, checkBinding, harnessBlocked } = await vite.ssrLoadModule('/src/features/bots/model/crewDelegation.ts')
  const binding = { trackId: 'main', botId: 'subtitle', mode: 'auto' }
  const base = { binding, botId: 'subtitle', harness: true, permission: 'full_access' }
  assert.equal(delegationCeiling(base), undefined)
  assert.equal(delegationCeiling({ ...base, locked: true }), 'deny')
  assert.equal(delegationCeiling({ ...base, permission: 'plan' }), 'deny')
  assert.equal(delegationCeiling({ ...base, permission: 'approval_required' }), 'ask')
  assert.equal(delegationCeiling({ ...base, binding: undefined, botId: 'environment' }), 'ask')
  assert.equal(delegationCeiling({ ...base, binding: undefined, botId: 'environment', permission: 'plan' }), 'deny')
  assert.equal(delegationCeiling({ ...base, botId: 'other' }), 'deny')
  assert.equal(delegationCeiling({ ...base, binding: { ...binding, mode: 'review' } }), 'ask')
  assert.equal(delegationCeiling({ ...base, apply: true }), 'ask')
  assert.equal(delegationCeiling({ ...base, binding: { ...binding, mode: 'advisory' }, apply: true }), 'deny')
  assert.doesNotThrow(() => checkBinding(binding, { ...binding }))
  assert.throws(() => checkBinding(binding, { ...binding, mode: 'review' }), /连接已改变/)
  assert.throws(() => checkBinding(undefined, binding), /连接已改变/)
  const specialist = { projects: ['p1'], policy: 'allow', harness: true }
  assert.equal(harnessBlocked(specialist, 'p1'), '')
  assert.match(harnessBlocked(specialist, 'p2'), /未指派/)
  assert.match(harnessBlocked({ ...specialist, harness: false }, 'p1'), /未允许/)
  assert.match(harnessBlocked({ ...specialist, policy: 'deny' }, 'p1'), /已禁用/)
})

test('勘景捕获限本机回环，审批不显示页面路径，回执必须属于当前授权环境', async t => {
  const vite = await startViteForModules()
  t.after(() => vite.close())
  const { captureOrigin, verifyDelegation } = await vite.ssrLoadModule('/src/features/bots/model/crewDelegation.ts')
  assert.equal(captureOrigin('http://localhost:3000/page?x=1#key'), 'http://localhost:3000')
  assert.equal(captureOrigin('https://[::1]/'), 'https://[::1]')
  for (const value of ['https://example.org', 'blob:http://localhost', 'file:///app', 'http://user@127.0.0.1', '地址']) {
    assert.throws(() => captureOrigin(value), /本机回环/)
  }
  const reply = { projectId: 'p', sessionId: 's', requestId: 'r', taskId: 't', envId: 'env1',
    botId: 'environment', capability: 'env.scout.v1' }
  const input = { botId: 'environment', scout: { mode: 'index', envId: 'env1' } }
  assert.equal(verifyDelegation(reply, 'p', input), reply)
  assert.throws(() => verifyDelegation({ ...reply, envId: 'env2' }, 'p', input), /回执/)
})
