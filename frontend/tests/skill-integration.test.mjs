import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* 接入说明：API 包装契约 / 草稿脏态 / 高级区域错误不吞 / 面板只显示服务端事实 */

let server, apiMod, draftMod, Panel, renderToStaticMarkup, HttpClient
const values = new Map()
globalThis.localStorage = {
  getItem: (k) => values.get(k) ?? null,
  setItem: (k, v) => values.set(k, String(v)),
  removeItem: (k) => values.delete(k),
}

before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  apiMod = await server.ssrLoadModule('/src/api/skillIntegrations.ts')
  draftMod = await server.ssrLoadModule('/src/features/workflow/components/import/skillIntegrationDraft.ts')
  Panel = (await server.ssrLoadModule('/src/features/workflow/components/import/SkillIntegrationPanel.tsx')).SkillIntegrationPanel
  HttpClient = (await server.ssrLoadModule('/src/api/http.ts')).HttpClient
  renderToStaticMarkup = await import('react-dom/server').then((m) => m.renderToStaticMarkup)
})

after(async () => {
  await server?.close()
  delete globalThis.localStorage
})

const integrationFixture = () => ({
  skillId: 'pkg_1.music',
  revision: 3,
  status: 'draft',
  source: { packageId: 'pkg_1', commitSha: 'abcdef1234567890', skillPath: 'skills/music/SKILL.md', contentHash: 'sha256:aa' },
  spec: apiMod.emptyIntegrationSpec(),
  checks: [],
  executionReady: false,
  checkedAt: null,
})

function clientWith(handler) {
  const calls = []
  const http = new HttpClient({ baseUrl: 'http://test.local', mode: 'http' }, {
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ?? null })
      const out = handler(String(url), init)
      return new Response(JSON.stringify(out.body), { status: out.status ?? 200, headers: { 'Content-Type': 'application/json' } })
    },
  })
  return { http, calls }
}

test('API 包装：GET / PUT / POST 走冻结路径与 body，URL 编码技能 id', async () => {
  const { http, calls } = clientWith((url) => {
    if (url.endsWith('/check')) return { body: { ...integrationFixture(), status: 'checked', revision: 4 } }
    if (url.includes('/skills/')) return { body: integrationFixture() }
    return { body: {} }
  })
  const resource = apiMod.createSkillIntegrationsResource(http)
  const spec = { ...apiMod.emptyIntegrationSpec(), purpose: 'helper' }

  const got = await resource.get('pkg_1/music')
  assert.equal(got.revision, 3)
  await resource.save('pkg_1/music', { expectedRevision: 3, spec })
  const checked = await resource.check('pkg_1/music', { expectedRevision: 3 })
  assert.equal(checked.status, 'checked')

  assert.equal(calls[0].method, 'GET')
  assert.match(calls[0].url, /\/skills\/pkg_1%2Fmusic\/integration$/)
  assert.equal(calls[1].method, 'PUT')
  assert.deepEqual(JSON.parse(calls[1].body), { expectedRevision: 3, spec })
  assert.equal(calls[2].method, 'POST')
  assert.match(calls[2].url, /\/skills\/pkg_1%2Fmusic\/integration\/check$/)
  assert.deepEqual(JSON.parse(calls[2].body), { expectedRevision: 3 })
})

test('自动整理只提交读取到的修订号，冲突不重试', async () => {
  const { http, calls } = clientWith(() => ({ status: 409, body: { code: 'integration_revision_conflict', message: '已更新' } }))
  const resource = apiMod.createSkillIntegrationsResource(http)
  await assert.rejects(resource.generate('pkg/film', 4), e => e.httpStatus === 409)
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/skills\/pkg%2Ffilm\/integration\/generate$/)
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].body), { expectedRevision: 4 })
})

test('只为通过检查且有步骤的视频技能创建工作流，缺失时显示服务端原因', () => {
  const spec = { purpose: 'video', execution: 'remotion', steps: [{ id: 'film' }] }
  const ready = { ...integrationFixture(), status: 'checked', executionReady: true, spec }
  const issue = draftMod.workflowGenerationIssue
  assert.equal(issue(ready), null)
  assert.ok(issue({ ...ready, status: 'draft' }))
  assert.match(issue({ ...ready, spec: { ...spec, purpose: 'helper' } }), /辅助/)
  assert.ok(issue({ ...ready, spec: { ...spec, steps: [] } }))
  assert.ok(issue({ ...ready, spec: { ...spec, execution: 'tool' } }))
  assert.equal(issue({ ...ready, executionReady: false, checks: [{ status: 'missing', message: '缺少依赖' }] }), '缺少依赖')
})

test('API 包装：412 变成 precondition_failed，界面据此走「重新读取」', async () => {
  const { http } = clientWith(() => ({ status: 412, body: { code: 'precondition_failed', message: 'revision mismatch' } }))
  const resource = apiMod.createSkillIntegrationsResource(http)
  await assert.rejects(
    () => resource.save('s1', { expectedRevision: 1, spec: apiMod.emptyIntegrationSpec() }),
    (err) => err instanceof Error && err.isPreconditionFailed === true,
  )
})

test('条件依赖保留条件文字，目录资源不降为单个CSS文件', () => {
  const items = [{kind: 'resource-dir', name: 'fonts/custom-family', required: true, when: '使用此画风时'}]
  const parsed = draftMod.parseAdvancedSection('requirements', JSON.stringify(items))
  assert.deepEqual(parsed.problems, [])
  assert.deepEqual(parsed.value, items)
  assert.ok(draftMod.parseAdvancedSection('requirements', JSON.stringify([{...items[0], when: ''}])).problems.length)
})

test('草稿脏态只看 spec：服务端 revision / checks 变化不算用户改动', () => {
  const saved = apiMod.emptyIntegrationSpec()
  assert.equal(draftMod.isIntegrationDirty(saved, draftMod.draftFrom(integrationFixture())), false)
  assert.equal(draftMod.isIntegrationDirty(saved, { ...saved, purpose: 'video' }), true)
  assert.equal(draftMod.isIntegrationDirty(saved, { ...saved, steps: [{ id: 'step-1', title: '', instruction: '', sourceRef: '', outputs: [], checkpoint: false }] }), true)
  assert.equal(draftMod.isIntegrationDirty(null, saved), true, '还没读到服务端就保存不了，算脏')
})

test('未知技能也能起草稿：空 spec 不编造步骤 / 输入 / 产物', () => {
  const spec = draftMod.draftFrom(null)
  assert.deepEqual(spec.steps, [])
  assert.deepEqual(spec.inputs, [])
  assert.deepEqual(spec.outputs, [])
  assert.deepEqual(spec.roles, [])
  assert.equal(spec.purpose, 'unknown')
  assert.equal(spec.tracks, 'unknown')
  assert.equal(spec.driver, undefined)
})

test('roles：旧 spec 没这个字段按 [] 处理，且不因此被判成「已修改」', () => {
  const { roles: _omit, ...legacy } = apiMod.emptyIntegrationSpec()
  assert.equal('roles' in legacy, false, '模拟旧草稿：老数据没有 roles 字段')
  const fact = { ...integrationFixture(), spec: legacy }
  const draft = draftMod.draftFrom(fact)
  assert.deepEqual(draft.roles, [])
  assert.equal(draftMod.isIntegrationDirty(legacy, draft), false)
  assert.deepEqual(draftMod.normalizeRoles(undefined), [])
  assert.deepEqual(draftMod.normalizeRoles(['style', 'nope', 3, 'style']), ['style'])
})

test('roles：可多选、不互斥；组件 + 动画手法 + 风格能同时成立', () => {
  let spec = apiMod.emptyIntegrationSpec()
  spec = draftMod.toggleRole(spec, 'component', true)
  spec = draftMod.toggleRole(spec, 'motion', true)
  spec = draftMod.toggleRole(spec, 'style', true)
  assert.deepEqual(spec.roles, ['component', 'motion', 'style'])
  spec = draftMod.toggleRole(spec, 'motion', false)
  assert.deepEqual(spec.roles, ['component', 'style'])
  assert.equal(draftMod.isIntegrationDirty({ ...apiMod.emptyIntegrationSpec(), roles: ['component'] }, spec), true)
})

test('辅助脚本不是「不可用」：描述讲清在别的流程里怎么用，又不说已验证', () => {
  assert.match(draftMod.rolesSummary([]), /没标角色/)
  assert.match(draftMod.rolesSummary(['analysis']), /分析工具辅助制作/)
  assert.match(draftMod.rolesSummary(['component', 'motion']), /组件、动画手法/)
  const workflow = draftMod.rolesSummary(['workflow', 'style'])
  assert.match(workflow, /完整制作流程/)
  assert.match(workflow, /有主工作流时仍可取用/)
  for (const roles of [[], ['helper'], ['component'], ['workflow']]) {
    assert.doesNotMatch(draftMod.rolesSummary(roles), /已验证|可执行|已试运行/)
  }
})

test('高级区域 JSON 错误全部列出，不合契约的枚举也不放过', () => {
  const bad = draftMod.parseAdvancedSection('inputs', '[{"id":"a","label":"台词","kind":"text"},{"id":"","label":"","kind":"smell","required":"yes"}]')
  assert.equal(bad.value, null)
  assert.ok(bad.problems.length >= 4, `预期多条错误，实际：${bad.problems.join(' | ')}`)
  assert.ok(bad.problems.some((p) => p.includes('inputs[0].required')))
  assert.ok(bad.problems.some((p) => p.includes('inputs[1].kind')))
  const notJson = draftMod.parseAdvancedSection('outputs', '[{')
  assert.equal(notJson.value, null)
  assert.match(notJson.problems[0], /不是合法 JSON/)
  const ok = draftMod.parseAdvancedSection('outputs', '[{"kind":"video","label":"成片"}]')
  assert.deepEqual(ok.problems, [])
})

test('保存前合并：任一高级区域坏掉就整份不提交，并指出是哪一块', () => {
  const spec = apiMod.emptyIntegrationSpec()
  const drafts = draftMod.initialAdvancedDrafts(spec)
  drafts.inputs = { text: 'nope', error: 'x' }
  drafts.outputs = { text: '[{"kind":"video","label":"成片"}]', error: null }
  const merged = draftMod.applyAdvancedDrafts(spec, drafts)
  assert.deepEqual(Object.keys(merged.problems), ['inputs'])
  assert.deepEqual(merged.spec.outputs, [{ kind: 'video', label: '成片' }])
})

test('本地提示只提醒、不宣称可执行；选了网页方式却没驱动会被标出', () => {
  const spec = { ...apiMod.emptyIntegrationSpec(), execution: 'native-page' }
  const warnings = draftMod.draftWarnings(spec)
  assert.ok(warnings.some((w) => w.includes('控制播放时间')))
  assert.ok(!warnings.some((w) => w.includes('还没有步骤')), '空步骤不在按钮旁重复喊（步骤区已有常驻空态）')
  assert.ok(!warnings.some((w) => w.includes('可执行')))
  assert.deepEqual(draftMod.draftWarnings({...spec,execution:'remotion'}),[])
})

test('面板首屏：说明原文不改、未试运行、不显示「已检查 / 可执行」', async () => {
  const { createElement } = await import('react')
  const html = renderToStaticMarkup(createElement(Panel, { skillId: 'pkg_1.music', skillName: '音乐视频', skillPath: 'skills/music/SKILL.md' }))
  assert.match(html, /正在读取接入说明/)
  assert.match(html, /原文保留在技能包里/)
  assert.match(html, /这份说明不代表实际作品已经验证/)
  assert.doesNotMatch(html, /实际工程还没有试运行过/)
  assert.match(html, /接入说明 ·|音乐视频|skills\/music\/SKILL\.md/)
  assert.doesNotMatch(html, /已检查/)
  assert.doesNotMatch(html, /已试运行/)
})

test('每个技能行只有析木审阅入口，分支确认后才允许自动入库', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/features/workflow/components/import/PackageInventoryStep.tsx', import.meta.url), 'utf8')
  assert.match(src, /请析木解读/)
  assert.match(src, /<SkillArchitectureReview/)
  assert.doesNotMatch(src, /<SkillIntegrationPanel|生成工作流|选做技能预设/)
  const review = readFileSync(new URL('../src/features/workflow/components/import/SkillArchitectureReview.tsx', import.meta.url), 'utf8')
  assert.match(review, /高级契约 JSON/)
  assert.match(review, /!result.spec.questions\?\.length && !workflowGenerationIssue\(result\)/)
  assert.doesNotMatch(src, /自动启动|runScript|execute/)
})

test('GitHub 解读与成员页共用析木专属引擎、思考强度与偏好，清空后跟随全局', async () => {
  const { architectOptions, architectTemplate } = await server.ssrLoadModule('/src/features/bots/services/memberProfiles.ts')
  const { createBot, updateBot } = await server.ssrLoadModule('/src/features/bots/model/botStore.ts')
  const globalEngine = architectOptions().engine
  const member = createBot(architectTemplate, 'architect-profile')
  assert.deepEqual(architectOptions(), { engine: globalEngine })
  const engine = { harness: 'codex', model: 'fixture', reasoningEffort: 'medium' }
  updateBot(member.id, { engine, instruction: '先核对依赖\n{{guide}}' })
  const options = architectOptions()
  assert.deepEqual(options, { engine, feedback: '先核对依赖' })
  const sent = []
  const resource = apiMod.createSkillIntegrationsResource({ post: (path, body) => sent.push({ path, body }) })
  await resource.generate('import', 0, options.engine, options.feedback)
  assert.deepEqual(sent[0].body, { expectedRevision: 0, ...options })
  updateBot(member.id, { engine: null })
  assert.deepEqual(architectOptions().engine, globalEngine)
})
