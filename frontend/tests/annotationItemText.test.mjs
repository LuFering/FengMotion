import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, m, timelineNotes
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  m = await server.ssrLoadModule('/src/features/workbench/model/timelineNoteText.ts')
  timelineNotes = await server.ssrLoadModule('/src/features/workbench/model/timelineNotes.ts')
})
after(async () => {
  await server?.close()
})

function throwsChinese(fn, pattern) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof Error, '应抛出 Error')
    assert.match(error.message, /[\u3400-\u9fff]/, `错误信息应为中文：${error.message}`)
    if (pattern) assert.match(error.message, pattern)
    return true
  })
}

test('readNoteItems 支持单条未编号文字、多行内容与前缀拆分', () => {
  assert.deepEqual(m.readNoteItems('把标题放大一号', 1), {
    instructions: ['把标题放大一号'],
    extra: '',
  })
  assert.deepEqual(m.readNoteItems('  第一行\n  第二行  ', 1), {
    instructions: ['第一行\n  第二行'],
    extra: '',
  })
  assert.deepEqual(m.readNoteItems('单条前说明\n改大标题', 1, '单条前说明\n'), {
    instructions: ['改大标题'],
    extra: '单条前说明',
  })
  assert.deepEqual(m.readNoteItems('总说明\r\n\r\n改标题\r\n慢一点', 1, '总说明\r\n'), {
    instructions: ['改标题\n慢一点'],
    extra: '总说明',
  })
  assert.deepEqual(m.readNoteItems('整体说明\n改大标题', 1, ''), {
    instructions: ['整体说明\n改大标题'],
    extra: '',
  })

  const exactCn = '字'.repeat(2000)
  assert.deepEqual(m.readNoteItems(exactCn, 1), {
    instructions: [exactCn],
    extra: '',
  })
})

test('readNoteItems 解析 2–8 条编号，保留通用前缀与多行内容', () => {
  const text = [
    '整体说明第一行',
    '整体说明第二行',
    '',
    '[1]   改标题',
    '保留描边',
    '',
    '再慢一点',
    '[2]   ',
    '人声更清晰',
    '  减少底噪  ',
  ].join('\n')

  assert.deepEqual(m.readNoteItems(text, 2), {
    instructions: ['改标题\n保留描边\n\n再慢一点', '人声更清晰\n  减少底噪'],
    extra: '整体说明第一行\n整体说明第二行',
  })

  const eight = [
    '统一说明',
    ...Array.from({ length: 8 }, (_, index) => `[${index + 1}] 第 ${index + 1} 条\n第 ${index + 1} 条续行`),
  ].join('\n')
  const parsed = m.readNoteItems(eight, 8)
  assert.equal(parsed.extra, '统一说明')
  assert.deepEqual(parsed.instructions, Array.from({ length: 8 }, (_, index) => `第 ${index + 1} 条\n第 ${index + 1} 条续行`))
})

test('readNoteItems 对数量、格式、空内容、前缀与注入编号抛中文 Error', () => {
  for (const count of [0, -1, 1.5, 2.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 9]) {
    throwsChinese(() => m.readNoteItems('单条要求', count), /数量/)
    throwsChinese(() => m.readNoteItems('[1] 一\n[2] 二', count), /数量/)
  }

  throwsChinese(() => m.readNoteItems('', 1), /修改要求/)
  throwsChinese(() => m.readNoteItems('  \r\n\t  ', 1), /修改要求/)
  throwsChinese(() => m.readNoteItems('总说明\n   ', 1, '总说明\n'), /修改要求/)
  throwsChinese(() => m.readNoteItems('改过的总说明\n旧要求', 1, '总说明\n'), /前缀|原文/)
  throwsChinese(() => m.readNoteItems('字'.repeat(2001), 1), /2000/)
  throwsChinese(() => m.readNoteItems('总说明\n' + '字'.repeat(2001), 1, '总说明\n'), /2000/)

  // 单条模式不接受编号行，也不能夹带注入编号
  throwsChinese(() => m.readNoteItems('[1] 改标题', 1), /编号/)
  throwsChinese(() => m.readNoteItems('改标题\n[2] 注入', 1), /编号/)
  throwsChinese(() => m.readNoteItems('总说明\n改标题\r[2] 注入', 1, '总说明\n'), /编号/)

  // 多条编号格式错误
  throwsChinese(() => m.readNoteItems('[1] 只有一项', 2), /编号|2000/)
  throwsChinese(() => m.readNoteItems('[1] 一\n[3] 三', 2), /编号|2000/)
  throwsChinese(() => m.readNoteItems('[2] 二\n[1] 一', 2), /编号|2000/)
  throwsChinese(() => m.readNoteItems('[1] 一\n[2] 二\n[3] 三', 2), /编号|2000/)
  throwsChinese(() => m.readNoteItems('[01] 一\n[2] 二', 2), /编号|2000/)
  throwsChinese(() => m.readNoteItems('[1] 一\n[2]   ', 2), /编号|2000/)
  throwsChinese(() => m.readNoteItems('[1] 一\n[2] 二', 3), /编号|2000/)
  throwsChinese(() => m.readNoteItems(`[1] ${'字'.repeat(2001)}\n[2] 二`, 2), /编号|2000/)
})

test('changeNoteItemText 替换单条时保留前缀并返回单条 prefix，可再次追加', () => {
  const replaced = m.changeNoteItemText('总说明\n旧要求', 1, '总说明\n', 0, '新要求\n第二行')
  assert.deepEqual(replaced, {
    text: '总说明\n新要求\n第二行',
    prefix: '总说明\n',
  })
  assert.deepEqual(m.readNoteItems(replaced.text, 1, replaced.prefix), {
    instructions: ['新要求\n第二行'],
    extra: '总说明',
  })

  const appended = timelineNotes.appendNumberedNote(replaced.text, 1, replaced.prefix, '追加一条')
  assert.equal(appended, '总说明\n[1] 新要求\n第二行\n[2] 追加一条')
  assert.deepEqual(m.readNoteItems(appended, 2), {
    instructions: ['新要求\n第二行', '追加一条'],
    extra: '总说明',
  })

  assert.deepEqual(m.changeNoteItemText('旧要求', 1, undefined, 0, '  新要求\r\n  第二行  '), {
    text: '新要求\n  第二行',
    prefix: '',
  })
})

test('changeNoteItemText 替换多条中的一条时保留前缀和其余多行内容', () => {
  const text = '总说明\n[1] 第一条第一行\n第一条第二行\n[2] 第二条\n[3] 第三条'
  const result = m.changeNoteItemText(text, 3, undefined, 1, '新的第二条\n第二行')
  assert.deepEqual(result, {
    text: '总说明\n[1] 第一条第一行\n第一条第二行\n[2] 新的第二条\n第二行\n[3] 第三条',
  })
  assert.equal('prefix' in result, false)
  assert.deepEqual(m.readNoteItems(result.text, 3), {
    instructions: ['第一条第一行\n第一条第二行', '新的第二条\n第二行', '第三条'],
    extra: '总说明',
  })

  // 行内方括号或未后接空格的编号行不算标记，可正常保留
  const safe = m.changeNoteItemText(
    '[1] 一\n[2] 二',
    2,
    undefined,
    0,
    '参考 [2] 样式\n[2]紧贴不算\n  [3] 缩进不算',
  )
  assert.deepEqual(m.readNoteItems(safe.text, 2), {
    instructions: ['参考 [2] 样式\n[2]紧贴不算\n  [3] 缩进不算', '二'],
    extra: '',
  })
})

test('changeNoteItemText 删除多条时重排编号，删至一条取消编号并返回 prefix 供再次追加', () => {
  const deletedMiddle = m.changeNoteItemText('总说明\n[1] 一\n多行一\n[2] 二\n[3] 三', 3, undefined, 1, null)
  assert.deepEqual(deletedMiddle, {
    text: '总说明\n[1] 一\n多行一\n[2] 三',
  })
  assert.equal('prefix' in deletedMiddle, false)

  const toFirst = m.changeNoteItemText('总说明\n[1] 第一行\n第一行续\n[2] 剩余要求', 2, undefined, 0, null)
  assert.deepEqual(toFirst, {
    text: '总说明\n剩余要求',
    prefix: '总说明\n',
  })
  assert.deepEqual(m.readNoteItems(toFirst.text, 1, toFirst.prefix), {
    instructions: ['剩余要求'],
    extra: '总说明',
  })

  const toSecond = m.changeNoteItemText('总说明\n[1] 第一行\n第一行续\n[2] 剩余要求', 2, undefined, 1, null)
  assert.deepEqual(toSecond, {
    text: '总说明\n第一行\n第一行续',
    prefix: '总说明\n',
  })

  const noExtra = m.changeNoteItemText('[1] 一\n[2] 二', 2, undefined, 0, null)
  assert.deepEqual(noExtra, {
    text: '二',
    prefix: '',
  })
  assert.equal(timelineNotes.appendNumberedNote(noExtra.text, 1, noExtra.prefix, '三'), '[1] 二\n[2] 三')

  const multiExtra = m.changeNoteItemText('总一\n总二\n[1] 一\n[2] 二', 2, undefined, 1, null)
  assert.deepEqual(multiExtra, {
    text: '总一\n总二\n一',
    prefix: '总一\n总二\n',
  })
  const appended = timelineNotes.appendNumberedNote(multiExtra.text, 1, multiExtra.prefix, '追加')
  assert.equal(appended, '总一\n总二\n[1] 一\n[2] 追加')
  assert.deepEqual(m.readNoteItems(appended, 2), {
    instructions: ['一', '追加'],
    extra: '总一\n总二',
  })

  // 8 条删到 7 条、再删至 1 条仍有效
  const eight = ['[1] 一', '[2] 二', '[3] 三', '[4] 四', '[5] 五', '[6] 六', '[7] 七', '[8] 八'].join('\n')
  const seven = m.changeNoteItemText(eight, 8, undefined, 7, null)
  assert.equal(seven.text, '[1] 一\n[2] 二\n[3] 三\n[4] 四\n[5] 五\n[6] 六\n[7] 七')
})

test('changeNoteItemText 删至零条仅保留原通用文字且不返回 prefix', () => {
  const withPrefix = m.changeNoteItemText('总说明\n改标题', 1, '总说明\n', 0, null)
  assert.deepEqual(withPrefix, { text: '总说明' })
  assert.equal('prefix' in withPrefix, false)

  const multiPrefix = m.changeNoteItemText('总一\n总二\n改标题', 1, '总一\n总二\n', 0, null)
  assert.deepEqual(multiPrefix, { text: '总一\n总二' })
  assert.equal('prefix' in multiPrefix, false)

  const noPrefix = m.changeNoteItemText('改标题', 1, undefined, 0, null)
  assert.deepEqual(noPrefix, { text: '' })
  assert.equal('prefix' in noPrefix, false)
})

test('changeNoteItemText 对索引、数量、前缀、空内容、超长与注入编号抛中文 Error', () => {
  const two = '[1] 一\n[2] 二'
  for (const index of [-1, 2, 3, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    throwsChinese(() => m.changeNoteItemText(two, 2, undefined, index, null), /序号/)
    throwsChinese(() => m.changeNoteItemText('单条', 1, undefined, index, null), /序号/)
  }

  for (const count of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 9]) {
    throwsChinese(() => m.changeNoteItemText(two, count, undefined, 0, null), /数量/)
  }

  throwsChinese(() => m.changeNoteItemText('总说明\n旧要求', 1, '总说明\n', 0, '   \r\n\t '), /修改要求/)
  throwsChinese(() => m.changeNoteItemText(two, 2, undefined, 0, ''), /修改要求/)
  throwsChinese(() => m.changeNoteItemText('旧要求', 1, '总说明\n', 0, '新要求'), /前缀|原文/)
  throwsChinese(() => m.changeNoteItemText('[1] 一', 2, undefined, 0, null), /编号|2000/)
  throwsChinese(() => m.changeNoteItemText('旧要求', 1, undefined, 0, undefined), /格式无效/)

  // 超长边界
  const exact = '字'.repeat(2000)
  assert.equal(m.changeNoteItemText('旧要求', 1, undefined, 0, exact).text, exact)
  throwsChinese(() => m.changeNoteItemText('旧要求', 1, undefined, 0, '字'.repeat(2001)), /2000/)
  throwsChinese(() => m.changeNoteItemText(two, 2, undefined, 0, `一${'字'.repeat(2000)}`), /2000/)

  // 注入编号（含 CR 换行、首行编号与单条模式）
  throwsChinese(() => m.changeNoteItemText(two, 2, undefined, 0, '改色\n[2] 伪造'), /编号/)
  throwsChinese(() => m.changeNoteItemText(two, 2, undefined, 1, '改色\n[3] 伪造'), /编号/)
  throwsChinese(() => m.changeNoteItemText(two, 2, undefined, 0, '[2] 伪造'), /编号/)
  throwsChinese(() => m.changeNoteItemText(two, 2, undefined, 0, '改色\r[2] 伪造'), /编号/)
  throwsChinese(() => m.changeNoteItemText(two, 2, undefined, 0, '改色\n[02] 伪造'), /编号/)
  throwsChinese(() => m.changeNoteItemText(two, 2, undefined, 0, '改色\n[2]'), /编号/)
  throwsChinese(() => m.changeNoteItemText('旧要求', 1, undefined, 0, '[1] 伪造'), /编号/)
  throwsChinese(() => m.changeNoteItemText('总说明\n旧要求', 1, '总说明\n', 0, '新要求\n[2] 伪造'), /编号/)
})

test('parseTimelineNoteText 保持原有 2–8 条编号行为并拒绝单条', () => {
  assert.deepEqual(m.parseTimelineNoteText('说明\n[1] 一\n[2] 二', 2), {
    instructions: ['一', '二'],
    extra: '说明',
  })
  assert.deepEqual(m.parseTimelineNoteText('[1] 一\n[2] 二\n[3] 三', 3), {
    instructions: ['一', '二', '三'],
    extra: '',
  })
  assert.equal(m.parseTimelineNoteText('[1] 一', 1), null)
  assert.equal(m.parseTimelineNoteText('单条未编号', 1), null)
  assert.equal(m.parseTimelineNoteText('说明\n[1] 一', 2), null)
  assert.equal(m.parseTimelineNoteText('[2] 二\n[1] 一', 2), null)
})
