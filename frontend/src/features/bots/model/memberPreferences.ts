import { availableMembers } from './members'
import { createBot, getBotStoreSnapshot, updateBot } from './botStore'
import { BOT_TEMPLATES } from './templates'
import type { Bot } from './types'

// 独占一行的变量连同分隔换行保存，避免输入框末尾出现不可删除的空行。
const variables = /(?:\r?\n)?\{\{[^{}]+\}\}/g

export function architectPreference(instruction: string) {
  return instruction.replace(variables, '')
}

/** 只替换可见文字。保留原配方中变量的写法、顺序、重复次数和未改动段落中的位置。 */
export function editArchitectPreference(instruction: string, next: string) {
  const before = architectPreference(instruction)
  if (before === next) return instruction
  let left = 0, right = 0
  while (left < before.length && before[left] === next[left]) left++
  while (right < Math.min(before.length, next.length) - left && before.at(-right - 1) === next.at(-right - 1)) right++
  let hidden = 0, cursor = 0, result = ''
  for (const token of instruction.matchAll(variables)) {
    const at = token.index - hidden
    const position = at === before.length ? next.length : at <= left ? at
      : next.length - Math.min(right, before.length - at)
    result += next.slice(cursor, position) + token[0]
    cursor = position
    hidden += token[0].length
  }
  return result + next.slice(cursor)
}

/** 预览成员在首次编辑时沿用草稿键。若同步期间已有同模板的正式成员，拒绝写回旧预览。 */
export function saveMemberPreference(member: Bot, previews: Bot[], change: { engine: Bot['engine'] } | { preference: string }) {
  const { bots } = getBotStoreSnapshot()
  const current = availableMembers(bots, previews).find(item => item.id === member.id)
  if (!current) throw new Error('成员已变化，请重新选择。')
  if ('preference' in change) {
    if (current.templateId !== 'architect' || current.copyOfTemplate) throw new Error('解读偏好仅适用于析木。')
    if (architectPreference(change.preference) !== change.preference) throw new Error('请直接描述解读偏好，技能说明会自动带入。')
  }
  const patch = 'engine' in change ? change : { instruction: editArchitectPreference(current.instruction, change.preference) }
  if ('instruction' in patch ? patch.instruction === current.instruction : patch.engine === current.engine) return
  if (!bots.some(item => item.id === current.id)) {
    const template = BOT_TEMPLATES.find(t => t.id === current.templateId)
    if (!template) throw new Error('缺少成员模板，请重新选择。')
    createBot(template, current.id)
  }
  updateBot(current.id, patch)
}
