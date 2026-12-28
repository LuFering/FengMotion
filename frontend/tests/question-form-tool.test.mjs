import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, mod

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  mod = await server.ssrLoadModule('/src/features/chat/model/questionForm.ts')
})

after(async () => {
  await server?.close()
})

test('识别原生结构化提问工具并兼容 Claude Code AskUserQuestion 与 FengMotion 格式', () => {
  assert.equal(mod.isQuestionToolName('AskUserQuestion'), true)
  assert.equal(mod.isQuestionToolName('item/tool/requestUserInput'), true)
  assert.equal(mod.isQuestionToolName('bash'), false)

  const forms = mod.extractStructuredToolForms([
    { id: 'c1', name: 'read', arguments: '{"path":"song.md"}' },
    {
      id: 'c2',
      name: 'AskUserQuestion',
      arguments: JSON.stringify({
        questions: [
          {
            header: '风格',
            question: '想要哪种画风？',
            multiSelect: false,
            options: [
              { label: '霓虹夜景（推荐）', description: '赛博电影感特写' },
              { label: '蜡笔绘本', description: '手绘温润质感' },
            ],
          },
          {
            header: '元素',
            question: '希望保留哪些元素？',
            multiSelect: true,
            options: ['雨滴霓虹', '车窗倒影'],
          },
        ],
      }),
    },
    {
      id: 'c3',
      name: 'request_user_input',
      arguments: JSON.stringify({
        id: 'confirm-cut',
        title: '确认剪辑段',
        questions: [
          { id: 'range', label: '想做哪一段？', type: 'radio', options: ['副歌 60 秒（推荐）', '整首 250 秒'] },
        ],
      }),
    },
  ])

  assert.equal(forms.length, 2)
  assert.equal(forms[0].id, 'c2')
  assert.equal(forms[0].title, '风格')
  assert.equal(forms[0].questions[0].type, 'radio')
  assert.equal(forms[0].questions[0].options[0], '霓虹夜景（推荐）：赛博电影感特写')
  assert.equal(forms[0].questions[1].type, 'checkbox')
  assert.equal(forms[1].id, 'confirm-cut')
  assert.equal(forms[1].title, '确认剪辑段')
})
