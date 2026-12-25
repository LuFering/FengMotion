import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, m
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  m = await server.ssrLoadModule('/src/features/workbench/model/timelineNoteText.ts')
})
after(async () => {
  await server?.close()
})

test('基础多目标中文解析：支持无自由文字与带自由文字，并 trim 结果', () => {
  assert.deepEqual(
    m.parseTimelineNoteText('[1] 把开场标题放大一号\n[2] 结尾淡出慢半秒', 2),
    {
      instructions: ['把开场标题放大一号', '结尾淡出慢半秒'],
      extra: '',
    },
  )

  assert.deepEqual(
    m.parseTimelineNoteText(
      '  整体节奏再收紧一些，保持原有配色  \n\n[1]   片头文字改成居中   \n[2]  背景音乐降低 3dB  \n[3]\t字幕底部上移 24px\t',
      3,
    ),
    {
      instructions: ['片头文字改成居中', '背景音乐降低 3dB', '字幕底部上移 24px'],
      extra: '整体节奏再收紧一些，保持原有配色',
    },
  )
})

test('支持最大 8 个目标连续编号', () => {
  const text = [
    '统一改完后重新预览',
    '[1] 片段一提亮',
    '[2] 片段二加粗标题',
    '[3] 片段三缩短 0.5 秒',
    '[4] 片段四换暖色调',
    '[5] 片段五补渐入动效',
    '[6] 片段六对齐鼓点',
    '[7] 片段七调低人声齿音',
    '[8] 片段八结尾留白一秒',
  ].join('\n')

  assert.deepEqual(m.parseTimelineNoteText(text, 8), {
    instructions: [
      '片段一提亮',
      '片段二加粗标题',
      '片段三缩短 0.5 秒',
      '片段四换暖色调',
      '片段五补渐入动效',
      '片段六对齐鼓点',
      '片段七调低人声齿音',
      '片段八结尾留白一秒',
    ],
    extra: '统一改完后重新预览',
  })
})

test('支持多行自由文字、多行指令以及标记后直接换行', () => {
  const text = [
    '',
    '  总要求第一行',
    '  总要求第二行  ',
    '',
    '[1]',
    '第一段第一行：把主标题改为白色',
    '第一段第二行：保留描边',
    '',
    '第一段第三行：入场稍慢一点',
    '[2]   ',
    '  第二段第一行：人声更清晰',
    '  第二段第二行：减少背景底噪  ',
    '',
  ].join('\n')

  assert.deepEqual(m.parseTimelineNoteText(text, 2), {
    instructions: [
      '第一段第一行：把主标题改为白色\n第一段第二行：保留描边\n\n第一段第三行：入场稍慢一点',
      '第二段第一行：人声更清晰\n  第二段第二行：减少背景底噪',
    ],
    extra: '总要求第一行\n  总要求第二行',
  })
})

test('支持 CRLF 换行并将多行结果规范为 LF', () => {
  const text =
    '  整体说明第一行\r\n整体说明第二行\r\n\r\n' +
    '[1]\r\n开场字幕加大\r\n并改为居中\r\n' +
    '[2] 过渡更快一点\r\n结尾留半秒黑屏\r\n'

  assert.deepEqual(m.parseTimelineNoteText(text, 2), {
    instructions: ['开场字幕加大\n并改为居中', '过渡更快一点\n结尾留半秒黑屏'],
    extra: '整体说明第一行\n整体说明第二行',
  })
})

test('只认行首 [数字] 后有空格或行尾的标记，其他写法归入正文', () => {
  const text = [
    '说明里提到 [1] 和 [2] 不算标记',
    '[1]紧贴中文不算标记',
    '  [1] 行首带空格不算标记',
    '[1] 正式第一项',
    '这里参考 [2] 的画面比例',
    '  [2] 缩进的编号不是下一项',
    '[2]紧贴文字不是下一项',
    '[2](https://example.com) 链接写法不是下一项',
    '[2]: 冒号紧贴不是下一项',
    '[2]：全角冒号也不是下一项',
    '[a] 非数字不是标记',
    '[] 空括号不是标记',
    '[-1] 负数不是标记',
    '[2] 正式第二项',
    '[3]无空格不算多号',
  ].join('\n')

  assert.deepEqual(m.parseTimelineNoteText(text, 2), {
    instructions: [
      [
        '正式第一项',
        '这里参考 [2] 的画面比例',
        '  [2] 缩进的编号不是下一项',
        '[2]紧贴文字不是下一项',
        '[2](https://example.com) 链接写法不是下一项',
        '[2]: 冒号紧贴不是下一项',
        '[2]：全角冒号也不是下一项',
        '[a] 非数字不是标记',
        '[] 空括号不是标记',
        '[-1] 负数不是标记',
      ].join('\n'),
      '正式第二项\n[3]无空格不算多号',
    ],
    extra: '说明里提到 [1] 和 [2] 不算标记\n[1]紧贴中文不算标记\n  [1] 行首带空格不算标记',
  })
})

test('count 不在 2 到 8 或非整数时拒绝', () => {
  const twoItems = '[1] 第一项\n[2] 第二项'
  assert.equal(m.parseTimelineNoteText('[1] 只有一项', 1), null)
  assert.equal(m.parseTimelineNoteText(twoItems, 0), null)
  assert.equal(m.parseTimelineNoteText(twoItems, -2), null)
  assert.equal(m.parseTimelineNoteText(twoItems, 2.5), null)
  assert.equal(m.parseTimelineNoteText(twoItems, Number.NaN), null)
  assert.equal(m.parseTimelineNoteText(twoItems, Number.POSITIVE_INFINITY), null)
  assert.equal(m.parseTimelineNoteText(twoItems, Number.NEGATIVE_INFINITY), null)

  const nineItems = Array.from({ length: 9 }, (_, i) => `[${i + 1}] 第 ${i + 1} 项`).join('\n')
  assert.equal(m.parseTimelineNoteText(nineItems, 9), null)
})

test('缺号、多号、乱序、非连续序号、重复编号与前导零均拒绝', () => {
  // 无编号或空输入
  assert.equal(m.parseTimelineNoteText('', 2), null)
  assert.equal(m.parseTimelineNoteText('   \r\n\t  ', 2), null)
  assert.equal(m.parseTimelineNoteText('只有自由文字，没有编号', 2), null)

  // 缺号
  assert.equal(m.parseTimelineNoteText('[1] 第一项', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] 第一项\n[2] 第二项', 3), null)

  // 多号
  assert.equal(m.parseTimelineNoteText('[1] 第一项\n[2] 第二项\n[3] 多出来的第三项', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] 第一项\n[2] 第二项\n[3]', 2), null)

  // 乱序
  assert.equal(m.parseTimelineNoteText('[2] 先写二\n[1] 后写一', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] 一\n[3] 三\n[2] 二', 3), null)

  // 非连续序号 / 不从 1 开始
  assert.equal(m.parseTimelineNoteText('[1] 一\n[3] 三', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] 一\n[2] 二\n[4] 四', 3), null)
  assert.equal(m.parseTimelineNoteText('[2] 二\n[3] 三', 2), null)
  assert.equal(m.parseTimelineNoteText('[0] 零\n[1] 一\n[2] 二', 2), null)

  // 重复编号
  assert.equal(m.parseTimelineNoteText('[1] 一\n[1] 重复一\n[2] 二', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] 一\n[2] 二\n[2] 重复二', 2), null)

  // 前导零
  assert.equal(m.parseTimelineNoteText('[01] 一\n[2] 二', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] 一\n[02] 二', 2), null)
})

test('任一条指令为空或仅含空白时拒绝', () => {
  assert.equal(m.parseTimelineNoteText('[1]\n[2] 第二项', 2), null)
  assert.equal(m.parseTimelineNoteText('[1]   \n\t  \n[2] 第二项', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] 第一项\n[2]', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] 第一项\n[2]   \r\n  ', 2), null)
  assert.equal(m.parseTimelineNoteText('[1] \u3000\u3000\n[2] 第二项', 2), null)
})

test('单条指令按 UTF-16 代码单元上限 2000 校验', () => {
  const exactCn = '字'.repeat(2000)
  assert.deepEqual(
    m.parseTimelineNoteText(`[1]   ${exactCn}  \n[2] 第二项`, 2),
    { instructions: [exactCn, '第二项'], extra: '' },
  )

  const overCn = '字'.repeat(2001)
  assert.equal(m.parseTimelineNoteText(`[1] ${overCn}\n[2] 第二项`, 2), null)
  assert.equal(m.parseTimelineNoteText(`[1] 第一项\n[2] ${overCn}`, 2), null)

  // 代理对 emoji 占 2 个 UTF-16 代码单元
  const exactWithEmoji = `${'a'.repeat(1998)}😀`
  assert.equal(exactWithEmoji.length, 2000)
  assert.deepEqual(
    m.parseTimelineNoteText(`[1] ${exactWithEmoji}\n[2] 第二项`, 2),
    { instructions: [exactWithEmoji, '第二项'], extra: '' },
  )

  const overWithEmoji = `${'a'.repeat(1999)}😀`
  assert.equal(overWithEmoji.length, 2001)
  assert.equal(m.parseTimelineNoteText(`[1] ${overWithEmoji}\n[2] 第二项`, 2), null)

  // CRLF 归并成 LF 后按单换行符计入长度
  const exactCrlf = `${'a'.repeat(1000)}\r\n${'b'.repeat(999)}`
  assert.deepEqual(
    m.parseTimelineNoteText(`[1] ${exactCrlf}\r\n[2] 第二项`, 2),
    { instructions: [`${'a'.repeat(1000)}\n${'b'.repeat(999)}`, '第二项'], extra: '' },
  )

  const overCrlf = `${'a'.repeat(1000)}\r\n${'b'.repeat(1000)}`
  assert.equal(m.parseTimelineNoteText(`[1] ${overCrlf}\r\n[2] 第二项`, 2), null)

  // 自由文字不受单条 2000 限制
  const longExtra = '总'.repeat(2500)
  assert.deepEqual(
    m.parseTimelineNoteText(`${longExtra}\n[1] 第一项\n[2] 第二项`, 2),
    { instructions: ['第一项', '第二项'], extra: longExtra },
  )
})
