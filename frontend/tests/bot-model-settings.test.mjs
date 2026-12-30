import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { installBrowserGlobals, startViteForModules } from './support/fake-studio.mjs'

installBrowserGlobals()
let server, preferences, profiles, store, drafts, members, previews
before(async () => {
  server = await startViteForModules()
  const load = path => server.ssrLoadModule('/src/features/bots/' + path + '.ts')
  preferences = await load('model/memberPreferences')
  profiles = await load('services/memberProfiles')
  store = await load('model/botStore')
  drafts = await load('model/botDrafts')
  members = await load('model/members')
})
beforeEach(() => {
  store.installMemberCatalog([])
  previews = members.newPreviews()
})
after(() => server?.close())
const preview = id => previews.find(bot => bot.templateId === id)

test('浏览与保留默认值不建成员，改模型时沿用预览 ID 和原有的项目草稿', () => {
  const bot = preview('architect')
  const initial = profiles.architectOptions()
  const key = drafts.taskKey('project', bot.id)
  drafts.setBotDraftText(key, '还没发送的委托', '')
  preferences.saveMemberPreference(bot, previews, { engine: null })
  preferences.saveMemberPreference(bot, previews, { preference: preferences.architectPreference(bot.instruction) })
  assert.equal(store.getBotStoreSnapshot().bots.length, 0)
  const engine = { harness: 'codex', model: 'test', reasoningEffort: 'high' }
  preferences.saveMemberPreference(bot, previews, { engine })
  const { bots } = store.getBotStoreSnapshot()
  assert.equal(bots.length, 1)
  assert.equal(members.availableMembers(bots, previews).find(m => m.templateId === 'architect').id, bot.id)
  assert.equal(drafts.getBotDrafts().drafts[key].text, '还没发送的委托')
  assert.deepEqual(profiles.architectOptions(), { engine })
  assert.equal(bots[0].instruction, bot.instruction)
  preferences.saveMemberPreference(bot, previews, { engine: null })
  assert.deepEqual(profiles.architectOptions(), initial)
})

test('解读偏好编辑保留历史变量原文和重复次序，变量不进入设置或技能解读反馈', () => {
  const bot = store.createBot(profiles.architectTemplate, 'old')
  const instruction = '优先核对\n{{ guide }}\n依赖与限制\n{{input_1}}\n{{guide}}'
  store.updateBot(bot.id, { instruction })
  assert.equal(preferences.architectPreference(instruction), '优先核对\n依赖与限制')
  const preference = '先检查\n依赖与限制'
  preferences.saveMemberPreference(bot, previews, { preference })
  const saved = store.getBotStoreSnapshot().bots[0]
  assert.equal(saved.instruction, instruction.replace('优先核对', '先检查'))
  assert.equal(profiles.architectOptions().feedback, preference)
  assert.deepEqual(saved.inputs, bot.inputs)
  assert.throws(() => preferences.saveMemberPreference(bot, previews, { preference: '{{new}}' }), /直接描述/)
  preferences.saveMemberPreference(bot, previews, { preference: '' })
  assert.equal(profiles.architectOptions().feedback, undefined)
  assert.equal(store.getBotStoreSnapshot().bots[0].instruction, '\n{{ guide }}\n{{input_1}}\n{{guide}}')
})

test('原生析木的默认说明可直接修改，析境只保存独立模型，副本不能改写解读偏好', () => {
  const architect = preview('architect')
  const scout = preview('environment')
  preferences.saveMemberPreference(architect, previews, { preference: '标出依赖' })
  preferences.saveMemberPreference(scout, previews, { engine: { harness: 'codex' } })
  const { bots } = store.getBotStoreSnapshot()
  assert.equal(profiles.primaryProfile(bots, 'architect').instruction, '标出依赖\n{{guide}}')
  assert.equal(profiles.primaryProfile(bots, 'environment').instruction, scout.instruction)
  assert.equal(profiles.memberProfiles(bots).find(m => m.id === 'environment').harness, 'codex')
  assert.throws(() => preferences.saveMemberPreference(scout, previews, { preference: '改写' }), /仅适用于析木/)
  const copy = store.createBot(profiles.architectTemplate, 'copy')
  store.updateBot(copy.id, { copyOfTemplate: true })
  assert.throws(() => preferences.saveMemberPreference(copy, previews, { preference: '改写' }), /仅适用于析木/)
  assert.equal(profiles.architectOptions().feedback, '标出依赖')
})

test('同步期间实体已替换预览时不另建成员，不覆盖已同步的模型', () => {
  const bot = preview('architect')
  store.createBot(profiles.architectTemplate, 'remote')
  assert.throws(() => preferences.saveMemberPreference(bot, previews, { engine: { harness: 'codex' } }), /成员已变化/)
  const { bots } = store.getBotStoreSnapshot()
  assert.equal(bots.length, 1)
  assert.equal(bots[0].id, 'remote')
  assert.equal(bots[0].engine, null)
})

test('顶栏点名后的第一份草稿与模型绑定同一成员，切换搭档与恢复跟随不改其他人的选择', () => {
  const script = preview('script')
  const scout = preview('environment')
  const key = drafts.taskKey('studio', script.id)
  drafts.setBotDraftText(key, '海浪先入画', '')
  const first = { harness: 'codex', model: 'script-model', reasoningEffort: 'medium' }
  const second = { harness: 'codex', model: 'scout-model' }
  preferences.saveMemberPreference(script, previews, { engine: first })
  preferences.saveMemberPreference(scout, previews, { engine: second })
  const find = id => profiles.primaryProfile(store.getBotStoreSnapshot().bots, id)
  assert.deepEqual(find('script').engine, first)
  assert.deepEqual(find('environment').engine, second)
  preferences.saveMemberPreference(find('script'), previews, { engine: null })
  assert.equal(find('script').engine, null)
  assert.equal(find('script').id, script.id)
  assert.equal(drafts.getBotDrafts().drafts[key].text, '海浪先入画')
  assert.deepEqual(find('environment').engine, second)
})
