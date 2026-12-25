const MIN_TARGET_COUNT = 2
const MAX_TARGET_COUNT = 8
const MIN_ITEM_COUNT = 1
const MAX_INSTRUCTION_LENGTH = 2000

/** 行首 `[数字]` 且后接空格或行尾的编号标记。 */
const MARKER_LINE = /^\[(\d+)\](?:[ \t](.*))?$/

const NOTE_FORMAT_ERROR = '请保留每条批注的 [编号] 和修改要求，每条最多 2000 字。'
const EMPTY_INSTRUCTION_ERROR = '请填写批注的修改要求。'
const COUNT_ERROR = '批注数量须为 1–8 的整数。'
const INDEX_ERROR = '批注序号超出范围。'
const TEXT_ERROR = '批注文字格式无效。'
const PREFIX_ERROR = '原文前缀已变化，无法区分首条批注。'
const PREFIX_FORMAT_ERROR = '批注前缀格式无效。'
const INSTRUCTION_ERROR = '批注修改要求格式无效。'
const INJECTED_MARKER_ERROR = '修改要求不能包含 [编号] 行，请保留每条批注的编号格式。'

export interface ParsedTimelineNoteText {
  instructions: string[]
  extra: string
}

/**
 * 解析多目标时间线批注的主草稿。
 *
 * 约定格式：可选的自由文字（位于第一个编号之前）+ 依次出现在行首的
 * `[1] ...` 至 `[count] ...`；单条指令允许跨多行直至下一编号或结尾。
 * 仅识别行首 `[数字]` 后接空格或行尾的标记；缺号、多号、乱序、非连续序号、
 * 前导零、空内容、单条超过 2000 个 UTF-16 代码单元或 `count` 不在 2–8 均返回 `null`。
 */
export function parseTimelineNoteText(
  text: string,
  count: number,
): ParsedTimelineNoteText | null {
  if (
    typeof text !== 'string' ||
    !Number.isInteger(count) ||
    count < MIN_TARGET_COUNT ||
    count > MAX_TARGET_COUNT
  ) {
    return null
  }

  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const extraLines: string[] = []
  const sections: string[][] = []

  for (const line of lines) {
    const match = MARKER_LINE.exec(line)
    if (match) {
      const expected = sections.length + 1
      if (expected > count || match[1] !== String(expected)) {
        return null
      }
      sections.push([match[2] ?? ''])
      continue
    }
    if (sections.length === 0) {
      extraLines.push(line)
    } else {
      sections[sections.length - 1].push(line)
    }
  }

  if (sections.length !== count) {
    return null
  }

  const instructions: string[] = []
  for (const sectionLines of sections) {
    const instruction = sectionLines.join('\n').trim()
    if (instruction.length === 0 || instruction.length > MAX_INSTRUCTION_LENGTH) {
      return null
    }
    instructions.push(instruction)
  }

  return {
    instructions,
    extra: extraLines.join('\n').trim(),
  }
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, '\n')
}

function assertCount(count: number): void {
  if (!Number.isInteger(count) || count < MIN_ITEM_COUNT || count > MAX_TARGET_COUNT) {
    throw new Error(COUNT_ERROR)
  }
}

/** 新指令不允许夹带行首 `[数字]` 标记，否则会改变条数或编号。 */
function hasInjectedMarker(instruction: string): boolean {
  return instruction.split('\n').some(line => MARKER_LINE.test(line))
}

function parseSingleItem(text: string, prefix: string | undefined): ParsedTimelineNoteText {
  const normalizedText = normalizeNewlines(text)
  const base = prefix === undefined ? '' : normalizeNewlines(prefix)
  if (prefix !== undefined && !normalizedText.startsWith(base)) {
    throw new Error(PREFIX_ERROR)
  }
  const instruction = (prefix === undefined ? normalizedText : normalizedText.slice(base.length)).trim()
  if (instruction.length === 0) throw new Error(EMPTY_INSTRUCTION_ERROR)
  if (instruction.length > MAX_INSTRUCTION_LENGTH) throw new Error(NOTE_FORMAT_ERROR)
  if (hasInjectedMarker(instruction)) throw new Error(INJECTED_MARKER_ERROR)
  return {
    instructions: [instruction],
    extra: prefix === undefined ? '' : base.trim(),
  }
}

/**
 * 读取主输入框最新文字中的批注条目。
 *
 * <p>count 为 1 时按单条未编号草稿读取，`prefix` 是首条前保留的原文前缀；
 * count 为 2–8 时按 `[1]`…`[count]` 编号格式读取并保留通用前缀与多行内容。
 * 数量、格式或注入编号错误均抛中文 Error，不猜测。</p>
 */
export function readNoteItems(text: string, count: number, prefix?: string): ParsedTimelineNoteText {
  if (typeof text !== 'string') throw new Error(TEXT_ERROR)
  if (prefix !== undefined && typeof prefix !== 'string') throw new Error(PREFIX_FORMAT_ERROR)
  assertCount(count)
  if (count === 1) return parseSingleItem(text, prefix)
  const parsed = parseTimelineNoteText(text, count)
  if (!parsed) throw new Error(NOTE_FORMAT_ERROR)
  return parsed
}

function serializeNoteItems(prefix: string, instructions: string[]): string {
  const lines: string[] = []
  for (const [index, instruction] of instructions.entries()) {
    lines.push(`[${index + 1}] ${instruction}`)
  }
  return prefix + lines.join('\n')
}

/**
 * 删除或替换主输入框中的一条批注，保留通用前缀与其余条目的多行内容。
 *
 * <p>`index` 从 0 开始；`instruction` 为 `null` 时删除，其他字符串表示替换该条。
 * 删至一条时自动取消编号，返回单条 prefix 供再次追加；删至零条仅保留原通用文字。
 * 数量、索引、格式错误或指令夹带编号标记时抛中文 Error。</p>
 */
export function changeNoteItemText(
  text: string,
  count: number,
  prefix: string | undefined,
  index: number,
  instruction: string | null,
): { text: string; prefix?: string } {
  if (typeof text !== 'string') throw new Error(TEXT_ERROR)
  if (prefix !== undefined && typeof prefix !== 'string') throw new Error(PREFIX_FORMAT_ERROR)
  assertCount(count)
  if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error(INDEX_ERROR)

  const parsed = readNoteItems(text, count, prefix)
  // 保留通用文字原有的缩进和空行，避免修改单条后再次追加时前缀失配。
  const original = normalizeNewlines(text)
  const originalPrefix = count === 1 ? normalizeNewlines(prefix ?? '')
    : original.slice(0, original.search(/^\[1\](?:[ \t]|$)/m))
  const instructions = [...parsed.instructions]

  if (instruction === null) {
    instructions.splice(index, 1)
  } else {
    if (typeof instruction !== 'string') throw new Error(INSTRUCTION_ERROR)
    const normalized = normalizeNewlines(instruction).trim()
    if (normalized.length === 0) throw new Error(EMPTY_INSTRUCTION_ERROR)
    if (normalized.length > MAX_INSTRUCTION_LENGTH) throw new Error(NOTE_FORMAT_ERROR)
    if (hasInjectedMarker(normalized)) throw new Error(INJECTED_MARKER_ERROR)
    instructions[index] = normalized
  }

  if (instructions.length === 0) {
    return { text: originalPrefix.replace(/\n$/, '') }
  }

  if (instructions.length === 1) {
    const nextPrefix = originalPrefix
    return {
      text: `${nextPrefix}${instructions[0]}`,
      prefix: nextPrefix,
    }
  }

  const nextText = serializeNoteItems(originalPrefix, instructions)
  const verified = parseTimelineNoteText(nextText, instructions.length)
  if (!verified || verified.extra !== parsed.extra ||
      verified.instructions.length !== instructions.length ||
      verified.instructions.some((item, itemIndex) => item !== instructions[itemIndex])) {
    throw new Error(NOTE_FORMAT_ERROR)
  }
  return { text: nextText }
}
