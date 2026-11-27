import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* 第九轮集成（N-FE-C 问题 3）：技能下拉把内置工作流与导入的技能分组，悬停显示中文用途与来源；
   旧后端没有 builtin 字段时退化为原样（不分组）。 */

let server, choice
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  choice = await server.ssrLoadModule('/src/features/skills/model/skillChoice.ts')
})
after(async () => { await server?.close() })

const skill = (id, name, extra = {}) => ({ id, name, packageId: 'p', source: 'o/r', commitSha: 'c', description: '', skillPath: 'SKILL.md', slug: id, enabled: true, fileCount: 1, ...extra })

test('有内置技能：内置在前成组，导入的技能另成一组并带来源', () => {
  choice.resetSkillState()
  const skills = [
    skill('i.1', 'video-director', { description: 'Directs music videos. Use for songs.', source: 'buzyowl/song-video-director' }),
    skill('b.1', '口播视频工作流', { builtin: true, source: 'fengmotion/builtin', description: 'FengMotion 内置。把一段口播视频剪成短视频并加字幕：必问平台画幅。用户上传了人物讲话视频时使用。' }),
  ]
  const model = choice.skillPickerModel('auto', skills, null)
  assert.deepEqual(model.options.map((o) => o.label), ['自动', '口播视频工作流', 'video-director', '不用技能'])
  const builtin = model.options.find((o) => o.value === 'b.1')
  assert.equal(builtin.group, '内置制作技能')
  assert.equal(builtin.title, '把一段口播视频剪成短视频并加字幕：必问平台画幅。')
  const imported = model.options.find((o) => o.value === 'i.1')
  assert.equal(imported.group, '导入的技能')
  assert.match(imported.title, /来源：buzyowl\/song-video-director/)
  assert.match(model.options.find((o) => o.value === 'auto').title, /自动选择/)
})

test('旧后端没有 builtin 字段：不分组，选项与原来一致', () => {
  choice.resetSkillState()
  const model = choice.skillPickerModel('auto', [skill('a.1', '宣传片'), skill('b.2', '口播')], null)
  assert.deepEqual(model.options.map((o) => o.label), ['自动', '宣传片', '口播', '不用技能'])
  assert.ok(model.options.every((o) => o.group === undefined))
})

test('skillHint：去掉内置前缀、取第一句、过长截断、空描述返回 undefined', () => {
  assert.equal(choice.skillHint('FengMotion 内置。做宣传片。其余说明'), '做宣传片。')
  assert.equal(choice.skillHint(''), undefined)
  assert.equal(choice.skillHint(null), undefined)
  assert.ok(choice.skillHint('长'.repeat(200)).endsWith('…'))
})
