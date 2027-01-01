import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* 第九轮 F1：刷新后技能控件显示项目当前沿用的技能（「沿用：xxx」），仍可改为自动 / 不用 / 别的技能。 */

let server, choice
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  choice = await server.ssrLoadModule('/src/features/skills/model/skillChoice.ts')
})
after(async () => { await server?.close() })

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const skill = (id, name) => ({ id, name, packageId: 'p', source: 'o/r', commitSha: 'c', description: '', skillPath: 'SKILL.md', slug: id, enabled: true, fileCount: 1 })
const skills = [skill('a.1', '宣传片'), skill('b.2', '口播')]
const labels = (m) => m.options.map((o) => o.label)

test('刷新后（没做过选择）项目沿用某技能：默认显示「沿用：名称」，其余选项都在', () => {
  choice.resetSkillState()
  const model = choice.skillPickerModel(choice.getSkillChoice('s1'), skills, { skillId: 'b.2', name: '口播' })
  assert.equal(model.value, 'inherit')
  assert.deepEqual(labels(model), ['沿用：口播', '自动', '宣传片', '口播', '不用技能'])
  assert.deepEqual(choice.skillRequestField(model.value), {}, '沿用不带字段，后端照旧沿用')
})

test('改为自动 / 不用 / 别的技能：控件跟着变，请求带对应字段', () => {
  const kept = { skillId: 'b.2', name: '口播' }
  for (const [picked, field] of [['auto', { skill: 'auto' }], ['none', { skill: 'none' }], ['a.1', { skill: 'a.1' }]]) {
    choice.setSkillChoice('s2', picked)
    const model = choice.skillPickerModel(choice.getSkillChoice('s2'), skills, kept)
    assert.equal(model.value, picked)
    assert.deepEqual(choice.skillRequestField(choice.getSkillChoice('s2')), field)
  }
  choice.setSkillChoice('s2', 'inherit')
  assert.equal(choice.skillPickerModel(choice.getSkillChoice('s2'), skills, kept).value, 'inherit')
})

test('项目此前选了「不用」：显示「沿用：不用技能」', () => {
  const model = choice.skillPickerModel('inherit', skills, { skillId: 'none', name: null })
  assert.equal(model.value, 'inherit')
  assert.equal(model.options[0].label, '沿用：不用技能')
})

test('明确没有沿用时默认显示「不用技能」；失效来源保留不可用身份', () => {
  for (const kept of [null, { skillId: null, name: null }]) {
    const model = choice.skillPickerModel('inherit', skills, kept)
    assert.equal(model.value, 'none')
    assert.ok(!labels(model).some((l) => l.startsWith('沿用')))
  }
  const missing = choice.skillPickerModel('inherit', skills, { skillId: 'gone.9', name: '已删', available: false })
  assert.equal(missing.value, 'inherit')
  /* 失效身份不靠标签前缀，由选择器旁的「技能不可用」标记表达（SkillPicker 读 kept.available） */
  assert.equal(missing.options[0].label, '已删')
  assert.equal(choice.skillPickerModel('gone.9', skills, { skillId: 'b.2', name: '口播' }).value, 'gone.9')
})

test('首页与工作台两处输入框一致：首页选已有项目也读取项目默认', () => {
  assert.match(src('features/workbench/components/RightPanel.tsx'), /<SkillPicker choiceKey=\{currentSession\?\.id \?\? workbenchProjectSkillKey\(projectId\)\} projectId=\{projectId\}/)
  assert.match(src('features/home/components/HomeComposer.tsx'), /<SkillPicker choiceKey=\{HOME_KEY\} projectId=\{projectId\}/)
  const picker = src('features/skills/components/SkillPicker.tsx')
  assert.match(picker, /useProjectSkillChoice\(projectId, disabled\)/, '一轮结束（控件重新可用）时重读沿用')
  assert.match(picker, /skillPickerModel\(choice, skills, kept\)/)
  assert.match(src('api/skills.ts'), /\/projects\/\$\{encodeURIComponent\(projectId\)\}\/skill-choice/)
})

test('清单含内置通用工作流 fm-prompt-first 且无沿用记录时：默认显示「默认：内置通用工作流」且不带 skill 字段', () => {
  const defaultSkill = { ...skill('00000000-0000-4000-8000-00000000b17e.e9b48ade2b7e', '内置通用工作流'), slug: 'fm-prompt-first', builtin: true, source: 'fengmotion/builtin' }
  const model = choice.skillPickerModel('inherit', [defaultSkill, ...skills], null)
  assert.equal(model.value, 'inherit')
  assert.equal(model.options[0].label, '默认：内置通用工作流')
  assert.deepEqual(choice.skillRequestField(model.value), {})
})
