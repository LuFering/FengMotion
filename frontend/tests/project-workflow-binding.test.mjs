import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let server, bindingsApi, workflowService, skillChoice, workflowPresentation, applicationService, apiIndex, cacheDir
const values = new Map()
const sessionValues = new Map()
globalThis.localStorage = {
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
}
globalThis.window = {
  sessionStorage: {
    getItem: (key) => sessionValues.get(key) ?? null,
    setItem: (key, value) => sessionValues.set(key, String(value)),
    removeItem: (key) => sessionValues.delete(key),
  },
}

before(async () => {
  cacheDir = mkdtempSync(join(tmpdir(), 'fengmotion-workflow-test-'))
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  bindingsApi = await server.ssrLoadModule('/src/api/projectWorkflowBindings.ts')
  workflowService = (await server.ssrLoadModule('/src/features/workflow/services/workflow/store.ts')).workflowService
  skillChoice = await server.ssrLoadModule('/src/features/skills/model/skillChoice.ts')
  workflowPresentation = await server.ssrLoadModule('/src/features/workflow/services/workflowPresentation.ts')
  applicationService = await server.ssrLoadModule('/src/features/workflow/services/workflowProjectBinding.ts')
  apiIndex = await server.ssrLoadModule('/src/api/index.ts')
})

after(async () => {
  await server?.close()
  if (cacheDir) rmSync(cacheDir, { recursive: true, force: true })
  delete globalThis.localStorage
  delete globalThis.window
})

const skill = {
  id: 'pkg_skill_1', packageId: 'pkg_1', source: 'owner/repo', commitSha: 'abc123456789',
  name: '音乐视频制作', description: '使用来源技能制作音乐视频。', skillPath: 'skills/music/SKILL.md',
  slug: 'music', enabled: true, fileCount: 4,
}

test('source Skill creates an editable prompt-first workflow with its source metadata retained on save', () => {
  const workflow = workflowService.createFromSourceSkill(skill)
  assert.equal(workflow.path, 'prompt-first')
  assert.equal(workflow.sourceSkillId, skill.id)
  assert.deepEqual(workflow.sourceSkillMeta, {
    name: skill.name, source: skill.source, commitSha: skill.commitSha,
    skillPath: skill.skillPath, packageId: skill.packageId,
  })
  assert.equal(workflow.nodes.find((node) => node.type === 'prompt')?.params.text, '')
  const saved = workflowService.saveWorkflow(workflow.id, { projectId: 'project-1', nodes: workflow.nodes, edges: workflow.edges })
  assert.equal(saved.sourceSkillId, skill.id)
  assert.deepEqual(saved.sourceSkillMeta, workflow.sourceSkillMeta)
})

test('project binding resource uses the frozen routes and publishes explicit put/delete updates', async () => {
  const calls = []
  const binding = {
    workflowId: 'wf-1', workflowName: '音乐视频工作流', skillId: skill.id,
    name: skill.name, source: skill.source, commitSha: skill.commitSha, skillPath: skill.skillPath,
    packageId: skill.packageId, boundAt: '2026-11-28T00:00:00Z', available: true,
  }
  const http = {
    get: async (path) => { calls.push(['GET', path]); return null },
    put: async (path, body) => { calls.push(['PUT', path, body]); return binding },
    del: async (path) => { calls.push(['DELETE', path]) },
  }
  const resource = bindingsApi.createProjectWorkflowBindingsResource(http)
  const events = []
  const unsubscribe = bindingsApi.subscribeProjectWorkflowBindingChanges((...event) => events.push(event))
  assert.equal(await resource.get('project one'), null)
  assert.equal(await resource.put('project one', { workflowId: binding.workflowId, workflowName: binding.workflowName, skillId: skill.id }), binding)
  await resource.remove('project one')
  unsubscribe()
  assert.deepEqual(calls, [
    ['GET', '/projects/project%20one/workflow-binding'],
    ['PUT', '/projects/project%20one/workflow-binding', { workflowId: 'wf-1', workflowName: '音乐视频工作流', skillId: skill.id }],
    ['DELETE', '/projects/project%20one/workflow-binding'],
  ])
  assert.deepEqual(events, [['project one', binding], ['project one', null]])
})

test('project-scoped home selection persists by session and moves to the created session', () => {
  skillChoice.resetSkillState()
  const one = skillChoice.homeSkillChoiceKey('project-1')
  const two = skillChoice.homeSkillChoiceKey('project-2')
  skillChoice.setActiveHomeChoiceKey(one)
  skillChoice.setSkillChoice(one, skill.id)
  assert.notEqual(one, two)
  skillChoice.resetSkillState()
  assert.equal(skillChoice.getSkillChoice(one), skill.id)
  skillChoice.setActiveHomeChoiceKey(one)
  skillChoice.moveSkillChoice(skillChoice.HOME_KEY, 'session-1')
  assert.equal(skillChoice.getSkillChoice('session-1'), skill.id)
  assert.equal(skillChoice.getSkillChoice(one), 'inherit')
})

test('unavailable selected skill stays visible and is not silently replaced by auto', () => {
  const model = skillChoice.skillPickerModel('removed-skill', [skill], { skillId: skill.id, name: skill.name, available: false, unavailableReason: '技能已停用' })
  assert.equal(model.value, 'removed-skill')
  assert.ok(model.options.some((option) => option.value === 'removed-skill' && option.disabled && option.label === '所选技能不可用'))
  assert.deepEqual(skillChoice.skillRequestField(model.value), { skill: 'removed-skill' })

  const inherited = skillChoice.skillPickerModel('inherit', [skill], { skillId: skill.id, name: skill.name, available: false, unavailableReason: '技能已停用' })
  assert.equal(inherited.value, 'inherit')
  /* 不可用由选择器旁的「技能不可用」标记表达，标签只写技能名；原因留在悬停提示里 */
  assert.equal(inherited.options[0].label, skill.name)
  assert.equal(inherited.options[0].title, '技能已停用')
})

test('legacy workflow descriptions may be absent without crashing the library', () => {
  assert.equal(workflowPresentation.workflowBrief({ nodes: [], description: undefined }), '')
})

function fakeApi({ initialBinding = null, failPutAfterWrite = false, failReadback = false, failPreset = false } = {}) {
  const calls = []
  let currentBinding = initialBinding
  const config = apiIndex.resolveApiConfig({ explicit: { baseUrl: 'http://fake.test/api' }, storage: null, skipEnv: true })
  const client = apiIndex.createStudioApiClient({ config, deps: { fetchImpl: async (url, init = {}) => {
    const method = init.method ?? 'GET'
    const path = new URL(String(url)).pathname
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, path, body })
    const respond = (status, value) => new Response(value === undefined ? null : JSON.stringify(value), { status, headers: value === undefined ? undefined : { 'content-type': 'application/json' } })
    if (path === '/api/skills') return respond(200, [skill])
    if (path.endsWith('/integration')) return respond(200, {revision:0,status:'draft',executionReady:false,spec:{purpose:'unknown'}})
    if (path.endsWith('/workflow-binding')) {
      if (method === 'GET') {
        if (failReadback && calls.filter((call) => call.method === 'GET' && call.path.endsWith('/workflow-binding')).length > 1) throw new TypeError('readback disconnected')
        return respond(200, currentBinding)
      }
      if (method === 'PUT') {
        currentBinding = {
          workflowId: body.workflowId, workflowName: body.workflowName, skillId: body.skillId,
          name: skill.name, source: skill.source, commitSha: skill.commitSha, skillPath: skill.skillPath,
          packageId: skill.packageId, boundAt: '2026-11-28T00:00:00Z', available: true,
        }
        if (failPutAfterWrite) throw new TypeError('response disconnected after commit')
        return respond(200, currentBinding)
      }
    }
    if (path.endsWith('/workflow/preset') && method === 'POST' && failPreset) {
      return respond(409, { error: { code: 'workflow_binding_conflict', message: '预设资料应用失败', requestId: 'req-preset' } })
    }
    return respond(method === 'DELETE' ? 204 : 200, method === 'DELETE' ? undefined : {})
  } } })
  apiIndex.installStudioHttpApi(client)
  return { calls, get binding() { return currentBinding }, reset: () => apiIndex.installStudioHttpApi(null) }
}

test('binding response loss is read back before deciding whether to keep the local project association', async () => {
  const mock = fakeApi({ failPutAfterWrite: true })
  try {
    const workflow = workflowService.createFromSourceSkill(skill)
    let saved
    const result = await applicationService.applyWorkflowToProject(workflow, 'project-reply-lost', (next) => { saved = next })
    assert.equal(result.binding.workflowId, workflow.id)
    assert.equal(mock.binding.workflowId, workflow.id)
    assert.equal(saved.projectId, 'project-reply-lost')
    assert.equal(mock.calls.some((call) => call.method === 'DELETE'), false)
    assert.deepEqual(mock.calls.filter((call) => call.path.endsWith('/workflow-binding')).map((call) => call.method), ['GET', 'PUT', 'GET'])
  } finally { mock.reset() }
})

test('unconfirmed binding response keeps the saved workflow and reports verification pending without compensation', async () => {
  const mock = fakeApi({ failPutAfterWrite: true, failReadback: true })
  try {
    const workflow = workflowService.createFromSourceSkill(skill)
    await assert.rejects(
      applicationService.applyWorkflowToProject(workflow, 'project-pending', () => {}),
      (error) => error.outcome === 'binding-unconfirmed',
    )
    assert.equal(workflowService.getWorkflow(workflow.id).projectId, 'project-pending')
    assert.equal(mock.binding.workflowId, workflow.id)
    assert.equal(mock.calls.some((call) => call.method === 'DELETE'), false)
  } finally { mock.reset() }
})

test('preset material failure keeps the newly saved binding and reports the incomplete step', async () => {
  const oldBinding = { workflowId: 'old-wf', workflowName: '旧工作流', skillId: 'old-skill', name: '旧技能', source: 'old/repo', commitSha: 'old', skillPath: 'SKILL.md', packageId: 'old-pkg', boundAt: '2026-11-27T00:00:00Z', available: true }
  const mock = fakeApi({ initialBinding: oldBinding, failPreset: true })
  try {
    const preset = {
      id: 'preset-1', name: '已审阅预设', description: '', status: 'active', skillPackageId: skill.packageId,
      sourceRepo: skill.source, skillPath: skill.skillPath, commitSha: skill.commitSha,
      mappingVersion: 1, createdAt: '2026-11-28T00:00:00Z',
      mapping: { name: '已审阅预设', description: '', slug: 'reviewed', promptScaffold: '', defaults: { duration: null, ratio: null }, requiredInputs: [], reviewChecklist: [], guide: [], components: [], instructedCommands: [], stepMapping: [], unmapped: [], truncatedSources: [] },
    }
    const workflow = workflowService.createFromSkillPreset(preset)
    await assert.rejects(
      applicationService.applyWorkflowToProject(workflow, 'project-preset', () => {}),
      (error) => error.outcome === 'preset-incomplete',
    )
    assert.equal(workflowService.getWorkflow(workflow.id).projectId, 'project-preset')
    assert.equal(mock.binding.workflowId, workflow.id)
    assert.equal(mock.binding.skillId, skill.id)
    assert.equal(mock.calls.some((call) => call.method === 'DELETE'), false)
    const bindingPut = mock.calls.findIndex((call) => call.method === 'PUT' && call.path.endsWith('/workflow-binding'))
    const presetPost = mock.calls.findIndex((call) => call.method === 'POST' && call.path.endsWith('/workflow/preset'))
    assert.ok(bindingPut >= 0 && presetPost > bindingPut)
  } finally { mock.reset() }
})

test('conditional binding writes distinguish no default from a specific previous workflow', async () => {
  const paths = []
  const resource = bindingsApi.createProjectWorkflowBindingsResource({
    put: async (path, input) => { paths.push(path); return input },
    del: async path => { paths.push(path) },
  })
  await resource.put('p', { workflowId: 'b', skillId: 's' }, '')
  await resource.remove('p', 'a/b ?')
  assert.deepEqual(paths, ['/projects/p/workflow-binding?expectedWorkflowId=', '/projects/p/workflow-binding?expectedWorkflowId=a%2Fb%20%3F'])
})

test('linking an ordinary canvas leaves the project default unchanged and duplication unlinks it', async t => {
  const wf = workflowService.createFromPath('prompt-first', 'general', '普通画布')
  const put = t.mock.method(workflowService, 'bindProjectWorkflow', async () => assert.fail('禁止改默认'))
  const remove = t.mock.method(workflowService, 'unbindProjectWorkflow', async () => assert.fail('禁止解绑'))
  const result = await applicationService.applyWorkflowToProject(wf, 'project-a', () => {})
  assert.equal(result.workflow.projectId, 'project-a')
  assert.equal(result.binding, null)
  assert.equal(put.mock.callCount() + remove.mock.callCount(), 0)
  assert.equal(workflowService.duplicateWorkflow(wf.id).projectId, null)
})

test('工作台和工作流库能读取多条只有绑定元数据的记录，未知更新时间排在最后并保留原文', () => {
  const key = 'fm-workflows-v2'
  const saved = values.get(key)
  const rows = [
    { id: 'legacy', projectId: 'p', name: '旧画布' },
    { id: 'source', projectId: 'q', name: '步骤', sourceSkillId: 's', sourceIntegrationRevision: 2 },
    { id: 'current', projectId: 'p', name: '有时间', updatedAt: '2026-12-27T08:00:00Z' },
  ]
  try {
    values.set(key, JSON.stringify(rows))
    const workflows = workflowService.listWorkflows()
    assert.deepEqual(workflows.map(w => w.id), ['current', 'legacy', 'source'])
    assert.equal(workflowPresentation.workflowUpdatedAt(workflows[2]), '')
    assert.equal(workflows[2].sourceGraphMode, 'steps-v1')
    assert.deepEqual(JSON.parse(values.get(key)), rows)
  } finally {
    if (saved == null) values.delete(key)
    else values.set(key, saved)
  }
})

test('reading a legacy skill reference never fabricates an editable graph or undefined version', () => {
  const legacy = { id: 'old', projectId: 'p', name: '旧工作流工作流', sourceSkillId: 'builtin', nodes: [], edges: [], updatedAt: '2026-01-01' }
  const key = 'fm-workflows-v2'
  const saved = values.get(key)
  try {
    values.set(key, JSON.stringify([legacy]))
    const reference = workflowService.getWorkflow(legacy.id)
    assert.equal(reference.definitionKind, 'skill-reference')
    assert.equal(reference.name, '旧工作流')
    workflowService.createFromPath('prompt-first', 'general')
    assert.deepEqual(JSON.parse(values.get(key)).find(w => w.id === legacy.id), legacy)
    assert.ok(!values.get('fm-workflow-versions-v1').includes('old@undefined'))
  } finally { values.set(key, saved) }
})

test('从画布设置默认技能按当前绑定做条件写，旧调用保留原路径', async () => {
  const calls = []
  const resource = bindingsApi.createProjectWorkflowBindingsResource({
    post: async (path, body) => { calls.push([path, body]); return null },
  })
  await resource.syncBySkill('project one', 'builtin', '')
  await resource.syncBySkill('project one', null, 'old/id')
  await resource.syncBySkill('project one', 'builtin')
  assert.deepEqual(calls, [
    ['/projects/project%20one/workflow-binding/by-skill?expectedWorkflowId=', { skillId: 'builtin' }],
    ['/projects/project%20one/workflow-binding/by-skill?expectedWorkflowId=old%2Fid', { skillId: null }],
    ['/projects/project%20one/workflow-binding/by-skill', { skillId: 'builtin' }],
  ])
})
