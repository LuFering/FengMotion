import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server
let adoptedSources
let scriptVoiceover
let BOT_KEY_PATTERN
let referencedKeys
let renderInstruction
let validateBot
let missingRequired
let mapJobState
let botReplyState
let botJobIntent
let isTerminal
let botStatusOf
let newBotFromTemplate
let duplicateName
let briefUserText
let renderBrief
let canFollowUp
let threadOf
let taskStateOf
let adoptionSection
let appendSection
let normalizeBot
let normalizeRun
let BOT_TEMPLATES

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  ;({
    adoptedSources,
    scriptVoiceover,
    BOT_KEY_PATTERN,
    referencedKeys,
    renderInstruction,
    validateBot,
    missingRequired,
    mapJobState,
    botReplyState,
    botJobIntent,
    isTerminal,
    botStatusOf,
    newBotFromTemplate,
    duplicateName,
    briefUserText,
    renderBrief,
    canFollowUp,
    threadOf,
    taskStateOf,
    adoptionSection,
    appendSection,
    normalizeBot,
    normalizeRun,
  } = await server.ssrLoadModule('/src/features/bots/model/botModel.ts'))
  ;({ BOT_TEMPLATES } = await server.ssrLoadModule('/src/features/bots/model/templates.ts'))
})

after(async () => {
  await server?.close()
})

const NOW = '2026-01-01T00:00:00.000Z'

function baseBot(overrides = {}) {
  return {
    id: 'bot-1',
    name: '测试 Bot',
    description: '',
    icon: 'bot',
    tone: 1,
    templateId: null,
    inputs: [{ key: 'topic', label: '主题', kind: 'text', required: true }],
    instruction: '围绕 {{topic}} 写一条短视频脚本',
    engine: null,
    skill: 'auto',
    outputMode: 'ask',
    projectId: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

function runOf(state, overrides = {}) {
  return {
    id: 'run-1',
    botId: 'bot-1',
    projectId: 'proj-1',
    sessionId: 'session-1',
    userMessageId: 'msg-1',
    inputs: {},
    prompt: '指令',
    engine: null,
    outputMode: 'ask',
    state,
    phase: null,
    reply: null,
    error: null,
    startedAt: NOW,
    finishedAt: null,
    ...overrides,
  }
}

function adoptionOf(runId, overrides = {}) {
  return {
    id: `adoption-${runId}`,
    botId: 'bot-1',
    projectId: 'proj-1',
    runId,
    heading: '### 测试 Bot · 结果 · 1月1日',
    adoptedAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
  }
}

test('只读作业的普通成稿可采用，结构化提问仍保持待补充', () => {
  assert.equal(mapJobState('awaiting_info'), 'awaiting_info')
  assert.equal(botReplyState('awaiting_info', 'ask', '### 分镜脚本\n正文'), 'completed')
  assert.equal(botReplyState('awaiting_info', 'ask', '<question-form>补充受众</question-form>'), 'awaiting_info')
  assert.equal(botReplyState('awaiting_info', 'ask', '<ask-question>补充主题</ask-question>'), 'awaiting_info')
  assert.equal(botReplyState('awaiting_info', 'ask', ''), 'awaiting_info')
  assert.equal(botReplyState('awaiting_info', 'draft', '### 工作稿'), 'awaiting_info')
  assert.equal(normalizeRun(runOf('awaiting_info', { reply: '### 分镜脚本' })).state, 'completed')
})

test('referencedKeys 去重、保持首次出现顺序并允许占位符内空格', () => {
  assert.deepEqual(
    referencedKeys('{{topic}} 与 {{ duration }}，再提一次 {{topic}} 和 {{  audience}}'),
    ['topic', 'duration', 'audience'],
  )
  assert.deepEqual(referencedKeys('没有占位符的指令'), [])
  assert.deepEqual(referencedKeys('{{a}}{{b}}{{a}}'), ['a', 'b'])
})

test('BOT_KEY_PATTERN 只接受合法变量名', () => {
  assert.equal(BOT_KEY_PATTERN.test('topic'), true)
  assert.equal(BOT_KEY_PATTERN.test('_maxChars2'), true)
  assert.equal(BOT_KEY_PATTERN.test('1topic'), false)
  assert.equal(BOT_KEY_PATTERN.test('max-chars'), false)
  assert.equal(BOT_KEY_PATTERN.test('a'.repeat(32)), true)
  assert.equal(BOT_KEY_PATTERN.test('a'.repeat(33)), false)
})

test('renderInstruction 选填留空渲染为未指定，未声明占位符原样保留', () => {
  const inputs = [
    { key: 'topic', label: '主题', kind: 'text', required: true },
    { key: 'style', label: '风格', kind: 'text', required: false },
  ]
  const out = renderInstruction(
    '主题={{ topic }}；风格={{style}}；未声明={{ unknown }}；原文结束',
    inputs,
    { topic: '咖啡测评', style: '   ' },
  )
  assert.equal(out, '主题=咖啡测评；风格=未指定；未声明={{ unknown }}；原文结束')
})

test('renderInstruction 缺少键值不残留占位符', () => {
  const inputs = [{ key: 'content', label: '内容', kind: 'longtext', required: true }]
  assert.equal(renderInstruction('{{content}}', inputs, {}), '未指定')
  assert.equal(renderInstruction('前缀 {{ content }} 后缀', inputs, { content: '正文' }), '前缀 正文 后缀')
})

test('missingRequired 只返回未填的必填项显示名', () => {
  const inputs = [
    { key: 'a', label: '主题', kind: 'text', required: true },
    { key: 'b', label: '受众', kind: 'text', required: false },
    { key: 'c', label: '文稿', kind: 'longtext', required: true },
  ]
  assert.deepEqual(missingRequired(inputs, { a: '   ', c: '内容' }), ['主题'])
  assert.deepEqual(missingRequired(inputs, { a: 'x', c: 'y' }), [])
})

test('validateBot 通过合法 Bot', () => {
  assert.deepEqual(validateBot(baseBot()), [])
  assert.deepEqual(validateBot(baseBot({ inputs: [], instruction: '写一条通用的开场白' })), [])
})

test('validateBot 校验名称：非空且不超过 40 字', () => {
  assert.ok(validateBot(baseBot({ name: '   ' })).some((issue) => issue.field === 'name'))
  assert.ok(validateBot(baseBot({ name: '字'.repeat(41) })).some((issue) => issue.field === 'name'))
  assert.deepEqual(validateBot(baseBot({ name: '字'.repeat(40) })), [])
})

test('validateBot 校验指令非空', () => {
  const issues = validateBot(baseBot({ instruction: '   ' }))
  assert.ok(issues.some((issue) => issue.field === 'instruction'))
})

test('validateBot 校验变量 key 合法、唯一且 label 非空', () => {
  const badDigit = baseBot({
    inputs: [{ key: '1bad', label: '主题', kind: 'text', required: true }],
    instruction: '{{1bad}}',
  })
  assert.ok(validateBot(badDigit).some((issue) => issue.field === 'inputs'))

  const badDash = baseBot({
    inputs: [{ key: 'bad-key', label: '主题', kind: 'text', required: true }],
    instruction: '{{bad-key}}',
  })
  assert.ok(validateBot(badDash).some((issue) => issue.field === 'inputs'))

  const duplicate = baseBot({
    inputs: [
      { key: 'topic', label: '主题', kind: 'text', required: true },
      { key: 'topic', label: '主题二', kind: 'text', required: false },
    ],
    instruction: '{{topic}}',
  })
  assert.ok(validateBot(duplicate).some((issue) => issue.field === 'inputs'))

  const blankLabel = baseBot({
    inputs: [{ key: 'topic', label: '  ', kind: 'text', required: true }],
  })
  assert.ok(validateBot(blankLabel).some((issue) => issue.field === 'inputs'))
})

test('validateBot 校验指令引用：有变量时至少引用一个，且不得引用未声明变量', () => {
  const noRef = validateBot(baseBot({ instruction: '请写一条短视频脚本' }))
  assert.ok(noRef.some((issue) => issue.field === 'instruction'))

  const undeclared = validateBot(baseBot({ instruction: '主题 {{topic}}，风格 {{style}}' }))
  assert.ok(undeclared.some((issue) => issue.field === 'instruction' && issue.message.includes('style')))

  assert.deepEqual(validateBot(baseBot({ instruction: '主题 {{ topic }}' })), [])
})

test('validateBot 校验已指定引擎缺少标识，并可同时返回多项错误', () => {
  assert.ok(validateBot(baseBot({ engine: { harness: '   ' } })).some((issue) => issue.field === 'engine'))
  assert.deepEqual(validateBot(baseBot({ engine: { harness: 'deepseek', model: 'm' } })), [])

  const issues = validateBot(baseBot({ name: '', instruction: '  ' }))
  assert.ok(issues.some((issue) => issue.field === 'name'))
  assert.ok(issues.some((issue) => issue.field === 'instruction'))
})

test('mapJobState 覆盖全部后端状态', () => {
  const table = [
    ['edited', 'completed'],
    ['rendered', 'completed'],
    ['awaiting_info', 'awaiting_info'],
    ['failed', 'failed'],
    ['interrupted', 'failed'],
    ['cancelled', 'cancelled'],
    ['accepted', 'running'],
    ['queued', 'running'],
    ['running', 'running'],
    ['submitting', 'running'],
    ['unknown', 'running'],
    ['其他状态', 'running'],
  ]
  for (const [input, expected] of table) {
    assert.equal(mapJobState(input), expected, `${input} 应映射为 ${expected}`)
  }
})

test('isTerminal 判定终态', () => {
  for (const state of ['completed', 'awaiting_info', 'failed', 'cancelled', 'unknown']) {
    assert.equal(isTerminal(state), true, `${state} 应为终态`)
  }
  for (const state of ['submitting', 'running']) {
    assert.equal(isTerminal(state), false, `${state} 不应为终态`)
  }
})

test('botStatusOf 优先级：运行中 > 上次失败 > 草稿 > 受阻 > 就绪', () => {
  const bot = baseBot()
  const blockedCtx = { issues: 3, engineState: 'not_connected', engineNote: '本机未接入这个引擎。' }

  assert.deepEqual(
    botStatusOf(bot, { ...blockedCtx, lastRun: runOf('running') }),
    { status: 'running', s: 'running', label: '运行中', reason: null },
  )
  assert.deepEqual(
    botStatusOf(bot, { ...blockedCtx, lastRun: runOf('submitting') }),
    { status: 'running', s: 'running', label: '运行中', reason: null },
  )
  assert.deepEqual(
    botStatusOf(bot, { ...blockedCtx, lastRun: runOf('failed') }),
    { status: 'failed', s: 'failed', label: '上次失败', reason: null },
  )
  assert.deepEqual(
    botStatusOf(bot, { ...blockedCtx, lastRun: runOf('completed') }),
    { status: 'draft', s: 'idle', label: '草稿', reason: '还有 3 项配置未完成' },
  )
  assert.deepEqual(
    botStatusOf(bot, { ...blockedCtx, lastRun: null }),
    { status: 'draft', s: 'idle', label: '草稿', reason: '还有 3 项配置未完成' },
  )
  assert.deepEqual(
    botStatusOf(bot, {
      issues: 0,
      engineState: 'not_connected',
      engineNote: '本机未接入这个引擎。',
      lastRun: runOf('completed'),
    }),
    { status: 'blocked', s: 'waiting', label: '受阻', reason: '本机未接入这个引擎。' },
  )
  assert.deepEqual(
    botStatusOf(bot, { issues: 0, engineState: 'available', engineNote: null, lastRun: runOf('completed') }),
    { status: 'ready', s: 'done', label: '就绪', reason: null },
  )
})

test('botStatusOf 引擎状态：not_connected / misconfigured / unknown 受阻，available / checking / null 就绪', () => {
  const bot = baseBot()
  for (const engineState of ['not_connected', 'misconfigured', 'unknown']) {
    assert.deepEqual(
      botStatusOf(bot, { issues: 0, engineState, engineNote: `${engineState} 说明`, lastRun: null }),
      { status: 'blocked', s: 'waiting', label: '受阻', reason: `${engineState} 说明` },
    )
  }
  for (const engineState of ['available', 'checking', null]) {
    assert.deepEqual(
      botStatusOf(bot, { issues: 0, engineState, engineNote: null, lastRun: null }),
      { status: 'ready', s: 'done', label: '就绪', reason: null },
    )
  }
})

test('botStatusOf 其它终态回落到配置判定，且不误用其它 Bot 的运行记录', () => {
  const bot = baseBot()
  for (const state of ['completed', 'awaiting_info', 'cancelled', 'unknown']) {
    assert.equal(
      botStatusOf(bot, { issues: 0, engineState: 'available', engineNote: null, lastRun: runOf(state) }).status,
      'ready',
    )
  }
  assert.equal(
    botStatusOf(bot, {
      issues: 0,
      engineState: 'available',
      engineNote: null,
      lastRun: runOf('running', { botId: 'bot-2' }),
    }).status,
    'ready',
  )
})

test('duplicateName 生成不冲突的副本名', () => {
  assert.equal(duplicateName('脚本', []), '脚本 副本')
  assert.equal(duplicateName('脚本', ['脚本']), '脚本 副本')
  assert.equal(duplicateName('脚本', ['脚本 副本']), '脚本 副本 2')
  assert.equal(duplicateName('脚本', ['脚本 副本', '脚本 副本 2']), '脚本 副本 3')
})

test('newBotFromTemplate 空白 Bot 字段符合约定', () => {
  const bot = newBotFromTemplate(null, NOW, 'id-blank')
  assert.equal(bot.id, 'id-blank')
  assert.equal(bot.name, '未命名 Bot')
  assert.equal(bot.description, '')
  assert.equal(bot.icon, 'bot')
  assert.equal(bot.tone, 1)
  assert.equal(bot.greeting, '把你想让我做的事告诉我。')
  assert.deepEqual(bot.ideas, [])
  assert.equal(bot.stage, 'plan')
  assert.equal(bot.deliverable, '结果')
  assert.deepEqual(bot.threads, {})
  assert.equal(bot.templateId, null)
  assert.deepEqual(bot.inputs, [{ key: 'content', label: '内容', kind: 'longtext', required: true }])
  assert.equal(bot.instruction, '{{content}}')
  assert.equal(bot.outputMode, 'ask')
  assert.equal(bot.skill, 'auto')
  assert.equal(bot.engine, null)
  assert.equal(bot.projectId, null)
  assert.equal(bot.createdAt, NOW)
  assert.equal(bot.updatedAt, NOW)
  assert.deepEqual(validateBot(bot), [])
})

test('七个模板字段符合约定且都能通过 validateBot', () => {
  assert.equal(BOT_TEMPLATES.length, 7)
  const byId = Object.fromEntries(BOT_TEMPLATES.map((template) => [template.id, template]))
  assert.deepEqual(Object.keys(byId).sort(), ['architect', 'environment', 'polish', 'review', 'script', 'subtitle', 'visual'])

  const script = byId.script
  assert.equal(script.name, '脚本编导')
  assert.equal(script.icon, 'fileText')
  assert.equal(script.tone, 0)
  assert.equal(script.stage, 'plan')
  assert.equal(script.deliverable, '分镜脚本')
  assert.equal(script.outputMode, 'ask')
  assert.equal(script.note, null)
  assert.deepEqual(
    script.inputs.map((input) => [input.key, input.label, input.kind, input.required, input.placeholder ?? null]),
    [
      ['topic', '主题', 'text', true, null],
      ['duration', '时长', 'text', true, '30 秒'],
      ['audience', '受众', 'text', false, null],
      ['style', '风格', 'text', false, null],
    ],
  )
  for (const word of ['镜号', '画面', '口播', '时长']) {
    assert.ok(script.instruction.includes(word), `脚本模板应包含「${word}」列要求`)
  }

  const polish = byId.polish
  assert.equal(polish.name, '口播润色师')
  assert.equal(polish.icon, 'text')
  assert.equal(polish.tone, 2)
  assert.equal(polish.stage, 'copy')
  assert.equal(polish.deliverable, '口播稿')
  assert.equal(polish.outputMode, 'ask')
  assert.equal(polish.note, null)
  assert.deepEqual(
    polish.inputs.map((input) => [input.key, input.label, input.kind, input.required]),
    [
      ['draft', '原稿', 'longtext', true],
      ['platform', '平台', 'text', false],
      ['tone', '语气', 'text', false],
    ],
  )
  assert.ok(polish.instruction.includes('主要改动'))

  const subtitle = byId.subtitle
  assert.equal(subtitle.name, '字幕断句')
  assert.equal(subtitle.icon, 'scan')
  assert.equal(subtitle.tone, 3)
  assert.equal(subtitle.stage, 'post')
  assert.equal(subtitle.deliverable, '字幕行')
  assert.equal(subtitle.outputMode, 'ask')
  assert.equal(subtitle.note, '自动转写未接入：请粘贴已有文稿，本 Bot 只负责断句排版，不生成时间码。')
  assert.deepEqual(
    subtitle.inputs.map((input) => [input.key, input.label, input.kind, input.required, input.placeholder ?? null]),
    [
      ['script', '文稿', 'longtext', true, null],
      ['maxChars', '每行字数', 'text', false, '16'],
    ],
  )

  const review = byId.review
  assert.equal(review.name, '审片员')
  assert.equal(review.stage, 'review')
  assert.equal(review.deliverable, '看片意见')
  assert.equal(review.tone, 4)
  assert.ok(['scan', 'bot'].includes(review.icon))
  assert.notEqual(review.icon, subtitle.icon)
  assert.equal(review.outputMode, 'ask')
  assert.deepEqual(
    review.inputs.map((input) => [input.key, input.label, input.kind, input.required]),
    [
      ['brief', '这条片子想达到什么', 'longtext', true],
      ['notes', '已注意到的问题', 'longtext', false],
    ],
  )
  for (const word of ['节奏', '画面', '文字', '声音']) {
    assert.ok(review.instruction.includes(word), `审片员模板应包含「${word}」维度`)
  }
  assert.ok(review.instruction.includes('看不到成片画面'))
  assert.ok(review.instruction.includes('不能编造'))

  for (const template of BOT_TEMPLATES) {
    assert.ok(
      ['plan', 'copy', 'post', 'review'].includes(template.stage),
      `${template.name} 应有合法制作环节`,
    )
    assert.equal(typeof template.deliverable, 'string')
    assert.ok(template.deliverable.trim().length > 0, `${template.name} 应有交付物名称`)
    assert.equal(typeof template.greeting, 'string', `${template.name} 应有开场白`)
    assert.ok(template.greeting.trim().length > 0, `${template.name} 开场白不能为空`)
    assert.ok(
      template.ideas.length >= 2 && template.ideas.length <= 3,
      `${template.name} 应有 2~3 条想法建议`,
    )
    const declared = new Set(template.inputs.map((input) => input.key))
    for (const idea of template.ideas) {
      assert.equal(typeof idea.label, 'string', `${template.name} 的想法缺少标签`)
      const labelLength = Array.from(idea.label).length
      assert.ok(
        labelLength >= 4 && labelLength <= 12,
        `${template.name} 想法标签应为 4~12 字：${idea.label}`,
      )
      assert.ok(
        (idea.values && Object.keys(idea.values).length > 0) || typeof idea.text === 'string',
        `${template.name} 的想法应预填 values 或 text：${idea.label}`,
      )
      if (idea.values) {
        for (const [key, value] of Object.entries(idea.values)) {
          assert.ok(declared.has(key), `${template.name} 想法预填了未声明变量：${key}`)
          assert.equal(typeof value, 'string')
        }
      }
      if (idea.text !== undefined) assert.equal(typeof idea.text, 'string')
    }

    const bot = newBotFromTemplate(template, NOW, `id-${template.id}`)
    assert.deepEqual(validateBot(bot), [], `${template.name} 模板应通过校验`)
    assert.equal(bot.templateId, template.id)
    assert.equal(bot.greeting, template.greeting)
    assert.equal(bot.stage, template.stage)
    assert.equal(bot.deliverable, template.deliverable)
    assert.deepEqual(bot.threads, {})
    assert.deepEqual(bot.ideas, template.ideas)
    assert.notEqual(bot.ideas, template.ideas)
    assert.notEqual(bot.ideas[0], template.ideas[0])
    assert.equal(bot.outputMode, 'ask')
    assert.equal(bot.skill, 'auto')
    assert.equal(bot.engine, null)
    assert.equal(bot.projectId, null)
    assert.equal(bot.createdAt, NOW)
    assert.equal(bot.updatedAt, NOW)
    assert.notEqual(bot.inputs, template.inputs)
    assert.notEqual(bot.inputs[0], template.inputs[0])
  }
})

test('七个模板选填留空时渲染为未指定，且没有未声明占位符', () => {
  const valuesByTemplate = {
    environment: { request: '整理事实索引' },
    architect: { guide: '依赖说明' },
    visual: { brief: '咖啡园' },
    script: { topic: '咖啡测评', duration: '30 秒' },
    polish: { draft: '这是一段书面原稿。' },
    subtitle: { script: '第一句。第二句。' },
    review: { brief: '看完第一版，想找出现在最影响观感的问题。' },
  }
  for (const template of BOT_TEMPLATES) {
    const declared = new Set(template.inputs.map((input) => input.key))
    assert.deepEqual(
      referencedKeys(template.instruction).filter((key) => !declared.has(key)),
      [],
      `${template.name} 不应引用未声明变量`,
    )
    const rendered = renderInstruction(template.instruction, template.inputs, valuesByTemplate[template.id])
    assert.ok(!rendered.includes('{{'), `${template.name} 渲染后不应残留占位符`)
    if (template.inputs.some(i => !i.required)) assert.ok(rendered.includes('未指定'), `${template.name} 选填留空应渲染为未指定`)
  }
})

test('briefUserText 只列已填输入，长文本截到 60 字加省略号，并支持补充要求', () => {
  const inputs = [
    { key: 'topic', label: '主题', kind: 'text', required: true },
    { key: 'duration', label: '时长', kind: 'text', required: true },
    { key: 'draft', label: '原稿', kind: 'longtext', required: false },
    { key: 'style', label: '风格', kind: 'text', required: false },
  ]
  assert.equal(
    briefUserText(inputs, { topic: '手冲咖啡入门', duration: '30 秒', draft: '  ', style: '' }),
    '主题：手冲咖啡入门 · 时长：30 秒',
  )
  assert.equal(
    briefUserText([{ key: 'draft', label: '原稿', kind: 'longtext', required: true }], {
      draft: '字'.repeat(60),
    }),
    `原稿：${'字'.repeat(60)}`,
  )
  assert.equal(
    briefUserText([{ key: 'draft', label: '原稿', kind: 'longtext', required: true }], {
      draft: '字'.repeat(61),
    }),
    `原稿：${'字'.repeat(60)}…`,
  )
  assert.equal(
    briefUserText(inputs, { topic: '手冲咖啡入门', duration: '30 秒' }, '语气更轻快'),
    '主题：手冲咖啡入门 · 时长：30 秒\n补充要求：语气更轻快',
  )
  assert.equal(briefUserText(inputs, {}, '只补充要求'), '补充要求：只补充要求')
  assert.equal(briefUserText(inputs, { topic: '手冲咖啡入门' }, '   '), '主题：手冲咖啡入门')
})

test('renderBrief 渲染指令并在有补充要求时追加到末尾', () => {
  const bot = baseBot({
    inputs: [
      { key: 'topic', label: '主题', kind: 'text', required: true },
      { key: 'audience', label: '受众', kind: 'text', required: false },
    ],
    instruction: '主题：{{topic}}，受众：{{audience}}',
  })
  assert.equal(renderBrief(bot, { topic: '手冲咖啡入门' }), '主题：手冲咖啡入门，受众：未指定')
  assert.equal(
    renderBrief(bot, { topic: '手冲咖啡入门' }, ' 更口语 '),
    '主题：手冲咖啡入门，受众：未指定\n\n补充要求：更口语',
  )
})

test('threadOf 按项目读取对话线', () => {
  const bot = baseBot({ threads: { 'proj-1': 'session-1', 'proj-2': 'session-2' } })
  assert.equal(threadOf(bot, 'proj-1'), 'session-1')
  assert.equal(threadOf(bot, 'proj-2'), 'session-2')
  assert.equal(threadOf(bot, 'proj-3'), null)
  assert.equal(threadOf(baseBot({ threads: {} }), 'proj-1'), null)
})

test('只读 Bot 由作业提供可解析的提问卡示例，用户原话与重试不叠加协议', async () => {
  const { splitQuestionForms } = await server.ssrLoadModule('/src/features/chat/model/questionForm.ts')
  const prompt = '结尾拿不准，给我两个方向选。'
  const run = Object.freeze(runOf('running', { prompt }))
  const intent = botJobIntent(run)
  assert.ok(intent.startsWith(prompt))
  assert.equal(run.prompt, prompt)
  assert.equal(botJobIntent(run), intent)
  const forms = splitQuestionForms(intent).filter(s => s.kind === 'form')
  assert.equal(forms.length, 1)
  assert.equal(forms[0].form.questions[0].type, 'radio')
  assert.equal(forms[0].form.questions[0].options.length, 2)
})

test('提交提问卡答案和直接改工作稿时原样发送', () => {
  const answer = '[form answers — direction]\n- 结尾想怎么拍？: 晨雾'
  assert.equal(botJobIntent({ prompt: answer, outputMode: 'ask' }), answer)
  const prompt = '把最后一句写进工作稿。'
  assert.equal(botJobIntent({ prompt, outputMode: 'draft' }), prompt)
})

test('canFollowUp 按项目区分对话线与最近一轮运行', () => {
  const bot = baseBot({
    threads: { 'proj-1': 'session-1', 'proj-2': 'session-2' },
  })
  const doneRun = runOf('completed', { startedAt: '2026-01-02T00:00:00.000Z' })
  const oldRunning = runOf('running', {
    id: 'run-old',
    startedAt: '2026-01-01T00:00:00.000Z',
  })
  const newRunning = runOf('running', {
    id: 'run-new',
    startedAt: '2026-01-03T00:00:00.000Z',
  })

  assert.equal(canFollowUp(bot, [], 'proj-1'), true)
  assert.equal(canFollowUp(bot, [doneRun], 'proj-1'), true)
  assert.equal(canFollowUp(bot, [oldRunning, doneRun], 'proj-1'), true)
  assert.equal(canFollowUp(bot, [doneRun, oldRunning], 'proj-1'), true)
  assert.equal(canFollowUp(bot, [doneRun, newRunning], 'proj-1'), false)
  // 其它项目的运行不参与本项目判断
  assert.equal(
    canFollowUp(
      bot,
      [doneRun, runOf('running', { id: 'run-p2', projectId: 'proj-2' })],
      'proj-1',
    ),
    true,
  )
  assert.equal(
    canFollowUp(bot, [runOf('running', { id: 'run-p2', projectId: 'proj-2' })], 'proj-2'),
    false,
  )
  assert.equal(canFollowUp(bot, [doneRun], 'proj-3'), false)
  assert.equal(canFollowUp(baseBot({ threads: {} }), [doneRun], 'proj-1'), false)
  assert.equal(canFollowUp(bot, [runOf('completed', { botId: 'bot-2' })], 'proj-1'), true)
  assert.equal(
    canFollowUp(bot, [doneRun, runOf('running', { botId: 'bot-2' })], 'proj-1'),
    true,
  )
})

test('normalizeBot 迁移旧数据：补字段并把 thread 转成 threads', () => {
  const legacy = baseBot({ templateId: 'script' })
  assert.equal('greeting' in legacy, false)
  assert.equal('ideas' in legacy, false)
  assert.equal('thread' in legacy, false)
  assert.equal('threads' in legacy, false)
  assert.equal('stage' in legacy, false)
  assert.equal('deliverable' in legacy, false)

  const script = BOT_TEMPLATES.find((template) => template.id === 'script')
  const migrated = normalizeBot(legacy)
  assert.equal(migrated.greeting, script.greeting)
  assert.deepEqual(migrated.ideas, script.ideas)
  assert.notEqual(migrated.ideas, script.ideas)
  assert.notEqual(migrated.ideas[0], script.ideas[0])
  assert.equal(migrated.stage, 'plan')
  assert.equal(migrated.deliverable, '分镜脚本')
  assert.deepEqual(migrated.threads, {})
  assert.equal('thread' in migrated, false)
  assert.equal(migrated.updatedAt, NOW)

  const blank = normalizeBot(baseBot({ templateId: 'not-a-template' }))
  assert.equal(blank.greeting, '把你想让我做的事告诉我。')
  assert.deepEqual(blank.ideas, [])
  assert.equal(blank.stage, 'plan')
  assert.equal(blank.deliverable, '结果')
  assert.deepEqual(blank.threads, {})
  assert.equal('thread' in blank, false)

  const savedThread = { projectId: 'proj-1', sessionId: 'session-1' }
  const kept = normalizeBot(
    baseBot({
      templateId: 'script',
      greeting: '',
      ideas: [{ label: '保留', text: '原样' }],
      thread: savedThread,
    }),
  )
  assert.equal(kept.greeting, '')
  assert.deepEqual(kept.ideas, [{ label: '保留', text: '原样' }])
  assert.equal(kept.stage, 'plan')
  assert.equal(kept.deliverable, '分镜脚本')
  assert.deepEqual(kept.threads, { 'proj-1': 'session-1' })
  assert.notEqual(kept.threads, savedThread)
  assert.equal('thread' in kept, false)

  const explicit = normalizeBot(
    baseBot({
      templateId: 'script',
      stage: 'copy',
      deliverable: '自定义交付物',
      threads: { 'proj-2': 'session-2' },
      thread: savedThread,
    }),
  )
  assert.equal(explicit.stage, 'copy')
  assert.equal(explicit.deliverable, '自定义交付物')
  assert.deepEqual(explicit.threads, { 'proj-1': 'session-1', 'proj-2': 'session-2' })

  const conflicting = normalizeBot(
    baseBot({
      templateId: 'script',
      threads: { 'proj-1': 'new-session' },
      thread: savedThread,
    }),
  )
  assert.deepEqual(conflicting.threads, { 'proj-1': 'new-session' })
})

test('taskStateOf 覆盖 idle / running / attention / review / adopted 全部分支', () => {
  const bot = baseBot({ id: 'bot-1' })
  const completed1 = runOf('completed', {
    id: 'run-1',
    startedAt: '2026-01-01T00:00:00.000Z',
  })
  const completed2 = runOf('completed', {
    id: 'run-2',
    startedAt: '2026-01-03T00:00:00.000Z',
  })

  // 没有运行（或只有别的 Bot / 别的项目）→ idle
  assert.equal(taskStateOf(bot, 'proj-1', [], []), 'idle')
  assert.equal(taskStateOf(bot, 'proj-1', [runOf('completed', { botId: 'bot-2' })], []), 'idle')
  assert.equal(taskStateOf(bot, 'proj-1', [runOf('completed', { projectId: 'proj-2' })], []), 'idle')

  // 最近一轮非终态 → running（即使更早已有完成）
  assert.equal(taskStateOf(bot, 'proj-1', [runOf('running')], []), 'running')
  assert.equal(taskStateOf(bot, 'proj-1', [runOf('submitting')], []), 'running')
  assert.equal(
    taskStateOf(
      bot,
      'proj-1',
      [completed1, runOf('running', { id: 'run-2', startedAt: '2026-01-02T00:00:00.000Z' })],
      [],
    ),
    'running',
  )

  // 最近一轮 failed / unknown / awaiting_info → attention
  for (const state of ['failed', 'unknown', 'awaiting_info']) {
    assert.equal(taskStateOf(bot, 'proj-1', [runOf(state)], []), 'attention', `${state} 应为 attention`)
    assert.equal(
      taskStateOf(
        bot,
        'proj-1',
        [completed1, runOf(state, { id: 'run-2', startedAt: '2026-01-02T00:00:00.000Z' })],
        [],
      ),
      'attention',
      `${state} 晚于完成轮应为 attention`,
    )
  }

  // 有已完成运行但没有采用 → review
  assert.equal(taskStateOf(bot, 'proj-1', [completed1], []), 'review')

  // 最近一次采用对应的就是最近一条完成运行 → adopted
  assert.equal(taskStateOf(bot, 'proj-1', [completed1], [adoptionOf('run-1')]), 'adopted')
  assert.equal(
    taskStateOf(bot, 'proj-1', [completed1, completed2], [adoptionOf('run-2')]),
    'adopted',
  )

  // 最近一条完成运行晚于采用对应的运行 → 又回到 review
  assert.equal(
    taskStateOf(bot, 'proj-1', [completed1, completed2], [adoptionOf('run-1')]),
    'review',
  )

  // 多次采用取最近一次采用对应的运行
  const adopt1 = adoptionOf('run-1', { id: 'a1', adoptedAt: '2026-01-02T00:00:00.000Z' })
  const adopt2 = adoptionOf('run-2', { id: 'a2', adoptedAt: '2026-01-04T00:00:00.000Z' })
  assert.equal(taskStateOf(bot, 'proj-1', [completed1, completed2], [adopt1, adopt2]), 'adopted')
  assert.equal(taskStateOf(bot, 'proj-1', [completed1, completed2], [adopt2, adopt1]), 'adopted')

  // 别的 Bot / 别的项目的采用记录不参与判断
  assert.equal(
    taskStateOf(bot, 'proj-1', [completed1], [adoptionOf('run-1', { botId: 'bot-2' })]),
    'review',
  )
  assert.equal(
    taskStateOf(bot, 'proj-1', [completed1], [adoptionOf('run-1', { projectId: 'proj-2' })]),
    'review',
  )

  // 取消等终态且没有已完成运行 → idle；有更早完成则按完成/采用判断
  assert.equal(taskStateOf(bot, 'proj-1', [runOf('cancelled')], []), 'idle')
  assert.equal(
    taskStateOf(
      bot,
      'proj-1',
      [completed1, runOf('cancelled', { id: 'run-2', startedAt: '2026-01-02T00:00:00.000Z' })],
      [],
    ),
    'review',
  )
})

test('adoptionSection 生成 decisions.md 小节标题与正文', () => {
  const bot = { name: '脚本编导', deliverable: '分镜脚本' }
  const run = { id: 'run-1', reply: '第一行\n第二行' }
  const section = adoptionSection(bot, run, '2026-12-25T08:00:00.000Z')
  assert.equal(section.heading, '### 脚本编导 · 分镜脚本 · 12月25日')
  assert.equal(
    section.body,
    [
      '- time: 2026-12-25T08:00:00.000Z',
      '- author: user（经 Bot 确认采用）',
      '- source: Bot「脚本编导」· 请求 run-1',
      '- status: active',
      '',
      '第一行',
      '第二行',
    ].join('\n'),
  )
  const withNullReply = adoptionSection(
    bot,
    { id: 'run-2', reply: null },
    '2026-01-01T00:00:00.000Z',
  )
  assert.equal(withNullReply.heading, '### 脚本编导 · 分镜脚本 · 1月1日')
  assert.ok(withNullReply.body.endsWith('- status: active\n\n'))
})

test('appendSection 覆盖有记录段、无记录段与空文件，且不改动已有内容', () => {
  const section = {
    heading: '### 脚本编导 · 分镜脚本 · 1月1日',
    body: '- time: 2026-01-01T00:00:00.000Z\n- status: active\n\n结果正文',
  }
  const block = `${section.heading}\n\n${section.body}`

  // 情况一：已有「## 记录」行，追加到文件末尾并空一行
  const withRecord = '# 关键决定\n\n## 记录\n\n（暂无）\n'
  const out1 = appendSection(withRecord, section)
  assert.ok(out1.startsWith(withRecord), '已有内容必须原样保留')
  assert.equal(out1, `${withRecord}\n${block}`)
  assert.equal(out1.split('## 记录').length - 1, 1)

  // 情况二：没有「## 记录」行，先在末尾补「## 记录」段
  const withoutRecord = '# 关键决定\n\n已有说明'
  const out2 = appendSection(withoutRecord, section)
  assert.ok(out2.startsWith(withoutRecord))
  assert.equal(out2, `${withoutRecord}\n\n## 记录\n\n${block}`)

  // 已有内容以空行结尾时不额外加空行
  const withTrailingBlank = '# 关键决定\n\n已有说明\n\n'
  assert.equal(appendSection(withTrailingBlank, section), `${withTrailingBlank}## 记录\n\n${block}`)

  // 情况三：空文件
  assert.equal(appendSection('', section), `## 记录\n\n${block}`)

  // 连续追加两节：节与节之间空一行，且不重复补「## 记录」
  const twice = appendSection(out1, {
    heading: '### 口播润色师 · 口播稿 · 1月2日',
    body: '第二节',
  })
  assert.ok(twice.startsWith(out1))
  assert.equal(
    twice,
    `${out1}\n\n### 口播润色师 · 口播稿 · 1月2日\n\n第二节`,
  )
  assert.equal(twice.split('## 记录').length - 1, 1)
})

test('normalizeRun 为旧记录补 userText / turn / phases', () => {
  const legacy = runOf('running', { prompt: '第一行指令\n第二行细节', phase: '整理分镜' })
  assert.equal('userText' in legacy, false)
  assert.equal('turn' in legacy, false)
  assert.equal('phases' in legacy, false)

  const migrated = normalizeRun(legacy)
  assert.equal(migrated.userText, '第一行指令')
  assert.equal(migrated.turn, 'brief')
  assert.deepEqual(migrated.phases, ['整理分镜'])
  assert.equal(migrated.phase, '整理分镜')

  const noPhase = normalizeRun(runOf('completed'))
  assert.equal(noPhase.userText, '指令')
  assert.equal(noPhase.turn, 'brief')
  assert.deepEqual(noPhase.phases, [])

  const kept = normalizeRun(
    runOf('completed', {
      userText: '我自己的原话',
      turn: 'followup',
      phases: [],
    }),
  )
  assert.equal(kept.userText, '我自己的原话')
  assert.equal(kept.turn, 'followup')
  assert.deepEqual(kept.phases, [])
})

test('botStore 读取旧版文档时自动补齐字段，对话线、采用与副本行为符合约定', async () => {
  const store = await server.ssrLoadModule('/src/features/bots/model/botStore.ts')
  const legacyBot = {
    id: 'bot-legacy',
    name: '旧脚本 Bot',
    description: '旧数据',
    icon: 'fileText',
    tone: 0,
    templateId: 'script',
    inputs: [
      { key: 'topic', label: '主题', kind: 'text', required: true },
      { key: 'duration', label: '时长', kind: 'text', required: true, placeholder: '30 秒' },
      { key: 'audience', label: '受众', kind: 'text', required: false },
      { key: 'style', label: '风格', kind: 'text', required: false },
    ],
    instruction: '主题：{{topic}}',
    thread: { projectId: 'proj-1', sessionId: 'session-old' },
    engine: null,
    skill: 'auto',
    outputMode: 'ask',
    projectId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  const newerBot = {
    ...legacyBot,
    id: 'bot-newer',
    name: '较新 Bot',
    icon: 'bot',
    tone: 1,
    templateId: null,
    thread: null,
    inputs: [{ key: 'content', label: '内容', kind: 'longtext', required: true }],
    instruction: '{{content}}',
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-03T00:00:00.000Z',
  }
  const legacyRun = {
    id: 'legacy-run',
    botId: 'bot-legacy',
    projectId: 'proj-1',
    sessionId: 'session-1',
    userMessageId: 'msg-1',
    inputs: { topic: '手冲咖啡入门', duration: '30 秒' },
    prompt: '第一行指令\n第二行细节',
    engine: null,
    outputMode: 'ask',
    state: 'completed',
    phase: '整理分镜',
    reply: '结果',
    error: null,
    startedAt: '2026-01-02T00:00:00.000Z',
    finishedAt: '2026-01-02T00:01:00.000Z',
  }
  const doc = {
    schemaVersion: 1,
    bots: [legacyBot, newerBot],
    runs: [legacyRun],
  }

  const storageData = new Map([['fengmotion:bots:v1', JSON.stringify(doc)]])
  const memoryStorage = {
    getItem(key) {
      return storageData.has(key) ? storageData.get(key) : null
    },
    setItem(key, value) {
      storageData.set(key, String(value))
    },
    removeItem(key) {
      storageData.delete(key)
    },
  }
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  })
  try {
    const snapshot = store.getBotStoreSnapshot()
    assert.equal(snapshot.saveError, null)
    assert.equal(snapshot.bots.length, 2)
    assert.deepEqual(snapshot.adoptions, [])

    const script = BOT_TEMPLATES.find((template) => template.id === 'script')
    const migratedBot = snapshot.bots.find((bot) => bot.id === 'bot-legacy')
    assert.equal(migratedBot.greeting, script.greeting)
    assert.deepEqual(migratedBot.ideas, script.ideas)
    assert.equal(migratedBot.stage, 'plan')
    assert.equal(migratedBot.deliverable, '分镜脚本')
    assert.deepEqual(migratedBot.threads, { 'proj-1': 'session-old' })
    assert.equal('thread' in migratedBot, false)
    assert.equal(migratedBot.updatedAt, '2026-01-01T00:00:00.000Z')

    const blankBot = snapshot.bots.find((bot) => bot.id === 'bot-newer')
    assert.equal(blankBot.greeting, '把你想让我做的事告诉我。')
    assert.deepEqual(blankBot.ideas, [])
    assert.equal(blankBot.stage, 'plan')
    assert.equal(blankBot.deliverable, '结果')
    assert.deepEqual(blankBot.threads, {})
    assert.equal('thread' in blankBot, false)

    const migratedRun = snapshot.runs[0]
    assert.equal(migratedRun.userText, '第一行指令')
    assert.equal(migratedRun.turn, 'brief')
    assert.deepEqual(migratedRun.phases, ['整理分镜'])

    assert.equal(store.lastUsedBotId(snapshot.bots, []), 'bot-newer')
    assert.equal(store.lastUsedBotId(snapshot.bots, snapshot.runs), 'bot-legacy')
    assert.equal(store.lastUsedBotId([], []), null)

    store.setBotThread('bot-legacy', 'proj-1', 'session-2')
    const withThread = store.getBotStoreSnapshot().bots.find((bot) => bot.id === 'bot-legacy')
    assert.deepEqual(withThread.threads, { 'proj-1': 'session-2' })
    assert.equal(withThread.updatedAt, '2026-01-01T00:00:00.000Z')
    const persisted = JSON.parse(storageData.get('fengmotion:bots:v1'))
    const persistedBot = persisted.bots.find((bot) => bot.id === 'bot-legacy')
    assert.deepEqual(persistedBot.threads, { 'proj-1': 'session-2' })
    assert.equal('thread' in persistedBot, false)
    assert.equal(persistedBot.updatedAt, '2026-01-01T00:00:00.000Z')

    // 按项目分开记录对话线，清除一个项目不影响另一个项目
    store.setBotThread('bot-legacy', 'proj-2', 'session-3')
    let threadsSnapshot = store.getBotStoreSnapshot().bots.find((bot) => bot.id === 'bot-legacy')
    assert.deepEqual(threadsSnapshot.threads, {
      'proj-1': 'session-2',
      'proj-2': 'session-3',
    })
    store.setBotThread('bot-legacy', 'proj-1', null)
    threadsSnapshot = store.getBotStoreSnapshot().bots.find((bot) => bot.id === 'bot-legacy')
    assert.deepEqual(threadsSnapshot.threads, { 'proj-2': 'session-3' })
    assert.equal(threadsSnapshot.updatedAt, '2026-01-01T00:00:00.000Z')

    // 采用记录：读取旧文档缺省为 []，记录可按 Bot + 项目筛选并持久化
    const adoption = {
      id: 'adoption-1',
      botId: 'bot-legacy',
      projectId: 'proj-1',
      runId: 'legacy-run',
      heading: '### 旧脚本 Bot · 分镜脚本 · 1月2日',
      adoptedAt: '2026-01-02T00:02:00.000Z',
    }
    const secondProjectAdoption = { ...adoption, id: 'adoption-2', projectId: 'proj-2' }
    const otherBotAdoption = { ...adoption, id: 'adoption-3', botId: 'bot-newer' }
    store.recordAdoption(adoption)
    store.recordAdoption(secondProjectAdoption)
    store.recordAdoption(otherBotAdoption)
    const withAdoptions = store.getBotStoreSnapshot()
    assert.deepEqual(withAdoptions.adoptions, [adoption, secondProjectAdoption, otherBotAdoption])
    assert.deepEqual(store.adoptionsOf(withAdoptions.adoptions, 'bot-legacy', 'proj-1'), [adoption])
    assert.deepEqual(store.adoptionsOf(withAdoptions.adoptions, 'bot-legacy', 'proj-2'), [
      secondProjectAdoption,
    ])
    assert.deepEqual(store.adoptionsOf(withAdoptions.adoptions, 'bot-newer', 'proj-1'), [
      otherBotAdoption,
    ])
    assert.deepEqual(store.adoptionsOf(withAdoptions.adoptions, 'bot-other', 'proj-1'), [])
    const persistedAdoptions = JSON.parse(storageData.get('fengmotion:bots:v1'))
    assert.deepEqual(persistedAdoptions.adoptions, [adoption, secondProjectAdoption, otherBotAdoption])

    // 删除快照带上该 Bot 的运行与采用记录，撤销后恢复
    const deleted = store.deleteBot('bot-legacy')
    assert.equal(deleted.bot.id, 'bot-legacy')
    assert.deepEqual(deleted.runs.map((run) => run.id), ['legacy-run'])
    assert.deepEqual(deleted.adoptions.map((item) => item.id), ['adoption-1', 'adoption-2'])
    const afterDelete = store.getBotStoreSnapshot()
    assert.equal(afterDelete.bots.some((bot) => bot.id === 'bot-legacy'), false)
    assert.equal(afterDelete.runs.length, 0)
    assert.deepEqual(afterDelete.adoptions.map((item) => item.id), ['adoption-3'])
    store.restoreBot(deleted)
    const afterRestore = store.getBotStoreSnapshot()
    assert.ok(afterRestore.bots.some((bot) => bot.id === 'bot-legacy'))
    assert.deepEqual(afterRestore.runs.map((run) => run.id), ['legacy-run'])
    assert.deepEqual(
      afterRestore.adoptions.map((item) => item.id).sort(),
      ['adoption-1', 'adoption-2', 'adoption-3'],
    )

    // 同一成员的另一项目不能挤掉本项目的任务。撤销删除也按相同规则保留历史。
    store.upsertRun({ ...migratedRun, id: 'active', state: 'running', finishedAt: null })
    store.upsertRun({ ...migratedRun, id: 'old', projectId: 'proj-3' })
    for (const projectId of ['proj-2', 'proj-1']) {
      for (let i = 0; i < 21; i++) {
        store.upsertRun({ ...migratedRun, projectId, id: projectId + '-' + i,
          startedAt: new Date(Date.UTC(2026, 1, i + 1)).toISOString() })
      }
    }
    const retained = store.getBotStoreSnapshot().runs
    assert.equal(retained.filter(r => r.projectId === 'proj-2').length, 20)
    assert.equal(retained.filter(r => r.projectId === 'proj-1').length, 22)
    assert.ok(retained.some(r => r.id === 'old'))
    assert.ok(retained.some(r => r.id === 'legacy-run' && r.reply === migratedRun.reply))
    assert.ok(retained.some(r => r.id === 'active'))
    assert.ok(!retained.some(r => r.id === 'proj-1-0'))
    store.restoreBot(store.deleteBot('bot-legacy'))
    assert.deepEqual(store.getBotStoreSnapshot().runs, retained)

    const copy = store.duplicateBot('bot-legacy')
    assert.deepEqual(copy.threads, {})
    assert.deepEqual(copy.ideas, migratedBot.ideas)
    assert.notEqual(copy.ideas, migratedBot.ideas)

    // 首次编辑直接沿用预览中的身份，多次保存同一预览不能创建重复的 Bot。
    store.createBot(script, 'starter')
    store.updateBot('starter', { name: '我的编导' })
    const saved = store.createBot(script, 'starter')
    assert.equal(saved.name, '我的编导')
    assert.equal(store.getBotStoreSnapshot().bots.filter((b) => b.id === 'starter').length, 1)
  } finally {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
    else delete globalThis.localStorage
  }
})

test('引用只取同一项目同一 Bot 的最新已采用原文，不带入更新未采用的稿件', () => {
  const bot = { id: 'b', deliverable: '脚本', templateId: 'script' }
  const run = { id: 'r', botId: 'b', projectId: 'p', state: 'completed', reply: '原文\n' }
  const entry = { botId: 'b', projectId: 'p', runId: 'r', adoptedAt: '2026-12-24' }
  const runs = [run, { ...run, id: 'next', reply: '新版本' }]
  assert.deepEqual(adoptedSources('p', [bot], runs, [entry]).map((s) => s.text), ['原文\n'])
  assert.deepEqual(adoptedSources('q', [bot], runs, [entry]), [])
  for (const patch of [{ projectId: 'q' }, { botId: 'z' }, { state: 'failed' }, { reply: ' ' }]) {
    assert.deepEqual(adoptedSources('p', [bot], [{ ...run, ...patch }], [entry]), [])
  }
  const missing = { ...entry, runId: 'gone', adoptedAt: '2026-12-25' }
  assert.deepEqual(adoptedSources('p', [bot], runs, [entry, missing]), [])
})

test('分镜表只取口播，保留转义竖线、去除拍摄提示，遇到歧义不提取', () => {
  const table = '| 镜号 | 画面 | 口播 | 时长 |\r\n| --- | :--- | ---: | --- |\r\n| 1 | 推近 | 第一行 | 4 秒 |\r\n| 2 | 远景 | 第二\\|行 | 5 秒 |'
  assert.equal(scriptVoiceover(table + '\n\n拍摄提示：自然光'), '第一行\n第二|行')
  assert.equal(scriptVoiceover(table.replace('口播', '说明')), null)
  assert.equal(scriptVoiceover(table + '\n| 3 | 少列 |'), null)
  assert.equal(scriptVoiceover(table + '\n\n' + table), null)
})

test('团队保留自定义身份，按专长交接，既有草稿和其他项目不受影响', async () => {
  const { identity, handoffDraft, nextMember, polishedCopy } = await server.ssrLoadModule('/src/features/bots/model/team.ts')
  const { scriptShots } = await server.ssrLoadModule('/src/features/bots/model/botModel.ts')
  const members = BOT_TEMPLATES.map(t => newBotFromTemplate(t, '2026-12-25T00:00:00Z', t.id))
  const [director, writer, subtitles, reviewer, visual] = members
  assert.equal(identity(director).title, '小羽 · 创意编导')
  assert.equal(identity({ ...director, name: '山野', tone: 2 }).portrait, null)
  assert.equal(identity({ ...director, name: '山野' }).name, '山野')
  assert.equal(nextMember(director, members), writer)
  assert.equal(nextMember(writer, members), subtitles)
  assert.equal(nextMember(visual, members), reviewer)
  assert.equal(nextMember(reviewer, members), undefined)
  const reply = '|镜号|画面|口播|时长|\n|---|---|---|---|\n|01|咖啡园|天亮了。|3 秒|'
  assert.deepEqual(scriptShots(reply), [{ number: '01', scene: '咖啡园', voice: '天亮了。', duration: '3 秒' }])
  const run = { id: 'r', botId: director.id, projectId: 'p', state: 'completed', reply }
  const draft = { values: { draft: '原文' }, text: '慢一点' }
  const sent = handoffDraft('p', director, run, writer, draft)
  assert.equal(sent.values.draft, '原文\n\n天亮了。')
  assert.equal(sent.text, '慢一点')
  assert.equal(sent.assigning, true)
  assert.deepEqual(handoffDraft('p', director, run, writer, sent), sent)
  assert.equal(handoffDraft('q', director, run, writer, draft), draft)
  assert.equal(handoffDraft('p', director, { ...run, state: 'failed' }, writer, draft), draft)
  assert.equal(polishedCopy('## 润色稿\n早安。\n\n## 主要改动\n更简短'), '早安。')
  assert.equal(polishedCopy('其他格式'), null)
  const existing = { ...writer, threads: { p: 'previous' } }
  const followup = handoffDraft('p', director, run, existing, draft)
  assert.equal(followup.values, draft.values)
  assert.match(followup.text, /^慢一点[\s\S]+天亮了。$/)
  assert.deepEqual(handoffDraft('p', director, run, existing, followup), followup)
  const edited = { ...run, botId: writer.id, reply: '## 润色稿\n早安。\n\n## 主要改动\n更简短' }
  const blank = { values: {}, text: '' }
  assert.equal(handoffDraft('p', writer, edited, subtitles, blank).values.script, '早安。')
  assert.equal(handoffDraft('p', writer, { ...edited, reply: '非标准原文' }, subtitles, blank).values.script, '非标准原文')
})

test('Bot 主对话只展示交付正文，执行窗使用同一轮用户要求', async () => {
  const { conversationItems, executionMessages, matchesDelivery } = await server.ssrLoadModule('/src/features/bots/model/conversation.ts')
  const delivered = { state: 'completed', reply: '分镜正文' }
  const message = { text: '分镜正文', executedTools: [{ name: 'commandExecution', done: true }] }
  assert.equal(matchesDelivery(delivered, message), true)
  for (const override of [{ streaming: true }, { failed: true }, { stopped: true }, { text: '另一版' }]) {
    assert.equal(matchesDelivery(delivered, { ...message, ...override }), false)
  }
  assert.equal(matchesDelivery({ ...delivered, state: 'running' }, message), false)
  const user = { id: 'u', role: 'user', text: '模板和完整指令' }
  const turn = { requestId: 'r', userMessageId: 'u', running: true, narration: '过程中的内容', reply: '部分回复' }
  const turns = new Map([['u', turn]])
  const partial = { id: 'a', role: 'ai', text: '半句', streaming: true, taskId: 'u' }
  assert.deepEqual(conversationItems([user], turns).map(i => i.m), [user])
  assert.deepEqual(conversationItems([user, partial], new Map()).map(i => i.m), [user])
  const final = { ...partial, streaming: false, text: '完整回复' }
  assert.deepEqual(conversationItems([user, final], new Map(), 'u').map(i => i.m), [user])
  turns.set('u', { ...turn, running: false, reply: '完整回复' })
  const beforeSave = conversationItems([user], turns)
  const afterSave = conversationItems([user, final], turns)
  assert.equal(beforeSave[1].key, afterSave[1].key)
  assert.deepEqual(afterSave.map(i => i.m), [user, final])
  assert.equal(beforeSave[1].m.text, '完整回复')
  turns.set('u', { ...turn, running: false, reply: null, outcome: { kind: 'failed', reason: '停止' } })
  assert.equal(conversationItems([user], turns)[1].m.text, '')
  assert.equal(executionMessages([user], [{ turn: 'brief', userMessageId: 'u', userText: '写一个分镜' }])[0].text, '写一个分镜')
  assert.equal(user.text, '模板和完整指令')
})

test('多人交接只接受本项目的指定采用记录，按接收人裁取内容，保留改过的草稿', async () => {
  const { handoffRun, handoffContent, handoffDraft } = await server.ssrLoadModule('/src/features/bots/model/team.ts')
  const [director, writer, subtitles, reviewer, visual] = BOT_TEMPLATES.map(t => newBotFromTemplate(t, '2026-12-25T00:00:00Z', t.id))
  const reply = '|镜号|画面|口播|时长|\n|---|---|---|---|\n|01|海面|清晨。|3 秒|'
  const run = { id: 'r', botId: director.id, projectId: 'p', state: 'completed', reply }
  const record = { projectId: 'p', botId: director.id, runId: 'r' }
  const pick = (runs, adopted) => handoffRun('p', director.id, 'r', runs, adopted)
  assert.equal(pick([run], [record]), run)
  assert.equal(pick([run], []), undefined)
  for (const patch of [{ projectId: 'other' }, { botId: writer.id }, { runId: 'old' }]) {
    assert.equal(pick([run], [{ ...record, ...patch }]), undefined)
  }
  for (const patch of [{ id: 'new' }, { projectId: 'other' }, { botId: writer.id }, { state: 'running' }, { reply: '' }]) {
    assert.equal(pick([{ ...run, ...patch }], [record]), undefined)
  }
  assert.equal(handoffContent(director, run, director), null)
  for (const bot of [writer, subtitles, visual, reviewer]) {
    const expected = [writer, subtitles].includes(bot) ? '清晨。' : reply
    assert.equal(handoffContent(director, run, bot).text, expected)
    const draft = handoffDraft('p', director, run, bot, { text: '', values: {} })
    assert.equal(draft.values[bot.inputs[0].key], expected)
    const edited = { ...draft, values: { [bot.inputs[0].key]: '手动编辑' }, assigning: false }
    assert.deepEqual(handoffDraft('p', director, run, bot, edited), { ...edited, assigning: true })
  }
})

test('并肩按专长配对，逐镜交接只预填当前项目的完成稿，保留草稿与手动修改', async () => {
  const { partnerFor, prepareShot } = await server.ssrLoadModule('/src/features/bots/model/pair.ts')
  const members = BOT_TEMPLATES.map(t => newBotFromTemplate(t, '2026-12-25T00:00:00Z', t.id))
  const director = members.find(b => b.id === 'script')
  const visual = members.find(b => b.id === 'visual')
  assert.equal(partnerFor(director, members), visual)
  assert.equal(partnerFor(visual, members), director)
  assert.equal(partnerFor(director, [director]), undefined)
  const reply = '|镜号|画面|口播|时长|\n|---|---|---|---|\n|01|山谷|晨雾|5 秒|\n|02|红果|出发|3 秒|'
  const run = { id: 'r', botId: director.id, projectId: 'p', state: 'completed', reply }
  const draft = { values: { brief: '日出', look: '胶片' }, text: '不要旁白' }
  const pass = (index, current = draft) => prepareShot('p', director, run, index, visual, current)
  for (const index of [-1, 2, 0.5, NaN]) assert.equal(pass(index), null)
  for (const patch of [{ state: 'running' }, { reply: '没有镜号' }, { projectId: 'q' }, { botId: 'other' }]) {
    assert.equal(prepareShot('p', director, { ...run, ...patch }, 0, visual, draft), null)
  }
  assert.equal(prepareShot('p', director, run, 0, director, draft), null)
  const first = pass(0)
  assert.equal(first.assigning, true)
  assert.equal(first.source.shot.number, '01')
  assert.match(first.values.brief, /^日出[\s\S]+山谷/)
  assert.doesNotMatch(first.values.brief, /红果/)
  const second = pass(1, first)
  assert.match(second.values.brief, /^日出[\s\S]+红果/)
  assert.doesNotMatch(second.values.brief, /山谷/)
  assert.equal(second.values.look, '胶片')
  assert.equal(second.text, draft.text)
  const edited = { ...first, values: { brief: '修改过的镜头' } }
  assert.deepEqual(pass(0, edited), edited)
  assert.equal(pass(1, edited), null)
  const follow = prepareShot('p', director, run, 1, { ...visual, threads: { p: 'session' } }, draft)
  assert.match(follow.text, /^不要旁白[\s\S]+红果/)
  assert.deepEqual(follow.values, draft.values)
})

test('并肩来源支持旧记录和无效字段，色板只取真实 6 位色值', async () => {
  const { readShotSource, replyColors } = await server.ssrLoadModule('/src/features/bots/model/pair.ts')
  const source = { runId: 'r', botId: 'b', name: '编导', index: 0, number: '01', scene: '山谷' }
  assert.deepEqual(readShotSource(source), source)
  for (const bad of [null, undefined, {}, { ...source, index: -1 }, { ...source, number: 1 }]) {
    assert.equal(readShotSource(bad), undefined)
  }
  assert.deepEqual(replyColors('文字 #abc #12345678 #abcdef #ABCDEF #ffd000'), ['#ABCDEF', '#FFD000'])
  assert.deepEqual(replyColors('无色号'), [])
})

test('镜头只关联同一项目与搭档当前会话，换版保留已有采用标记', async () => {
  const { pairedResults, shotKey } = await server.ssrLoadModule('/src/features/bots/model/pair.ts')
  const partner = { id: 'v', threads: { p: 's' } }
  const run = {
    id: 'one', botId: 'v', projectId: 'p', sessionId: 's', state: 'completed',
    shot: { botId: 'script', runId: 'script-v1', number: '03', index: 2 },
    startedAt: '2026-12-25T00:00:00Z', reply: '推近',
  }
  const newer = { ...run, id: 'two', startedAt: '2026-12-25T00:01:00Z' }
  const results = pairedResults('p', partner, [newer, run, { ...newer, id: 'other', sessionId: 'old' },
    { ...newer, id: 'new', state: 'running' }, { ...newer, id: 'q', projectId: 'q' }], new Set(['one']))
  assert.deepEqual(results.get(shotKey('script-v1', 2)), { run: newer, adopted: true })
  assert.equal(results.has(shotKey('script-v2', 2)), false)
  const section = adoptionSection({ name: '小帧', deliverable: '视觉方案' }, run, run.startedAt)
  assert.match(section.heading, /视觉方案 · 镜头 03/)
})
