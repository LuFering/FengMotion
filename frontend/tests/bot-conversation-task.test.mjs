import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { startViteForModules } from './support/fake-studio.mjs'

const vite = await startViteForModules()
after(() => vite.close())
const { ConversationTask } = await vite.ssrLoadModule('/src/features/bots/components/ConversationTask.tsx')
const sample = { time: 1.025, before: '🌊海风吹来', after: '🌊海风\n吹来' }

function render(fields) {
  const task = {
    projectId: 'spring', sessionId: 'opening', taskId: 'caption', requestId: 'draft', botId: 'subtitle',
    capability: 'subtitle.reflow.v1', state: 'delivered', sourceHash: 'source', summary: '调整了字幕停顿。',
    track: 'captions/main.json', updatedAt: '2026-12-30T00:00:00Z', ...fields,
  }
  return renderToStaticMarkup(h(ConversationTask, { task, crew: { items: [task] }, locate() {} }))
}

test('字幕样例按实际起点和 Unicode 字数核对，不将局部检查说成整轨通过', () => {
  const html = render({ diff: [sample, { ...sample, time: 1.9 }], maxChars: 3, reflowed: 18 })
  for (const text of ['00:01.025', '正文一致', '时间有序', '每行 ≤ 3 字', '下一句', '采用到工作稿']) {
    assert.ok(html.includes(text), text)
  }
  assert.match(html.replace(/<[^>]+>/g, ''), /2 句样例/)
  assert.doesNotMatch(html, /整轨通过|时间码不变|18 句样例/)
})

test('后续样例的正文或时码不匹配也应直接提示，不因当前句通过而漏报', () => {
  const html = render({ diff: [sample, { ...sample, time: 0, after: '🌊海风，\n吹来' }], maxChars: 3 })
  for (const text of ['正文有变', '时间异常', '请核对行宽']) assert.ok(html.includes(text), text)
  assert.match(html.replace(/<[^>]+>/g, ''), /正文有变 · 第 2 句/)
  assert.doesNotMatch(html, /时间有序|正文一致/)
  assert.doesNotMatch(render({ diff: [{ ...sample, time: -1 }] }), /00:00|时间有效|下一句/)
})

test('只给未答复且可从 Bot 页续答的任务提供选项', () => {
  const question = { state: 'awaiting_info', question: '每行最多几个字？', choices: ['12', '16'], field: 'maxChars' }
  assert.match(render(question), /每行 12 字/)
  assert.doesNotMatch(render({ ...question, answered: true }), /每行 12 字/)
  for (const field of [{ targetFile: 'data' }, { targetFiles: ['data'] }]) {
    const html = render({ ...question, ...field })
    assert.match(html, /去工作台回答/)
    assert.doesNotMatch(html, /每行 12 字/)
  }
})

test('展示真实阶段、错误和交付能力，建议或无来源候选不提供采用', () => {
  assert.match(render({ state: 'running', phase: '检查字幕', partial: '第 2 句' }), /检查字幕.*第 2 句.*停止/s)
  assert.match(render({ state: 'failed', error: '原稿已变化' }), /role="alert">原稿已变化/)
  for (const props of [{ advisory: true }, { sourceHash: null }, { state: 'applied' }, { state: 'reviewed' }]) {
    assert.doesNotMatch(render(props), /采用到工作稿/)
  }
  const preview = render({ previewCount: 2, frames: [12, 20], evidence: ['开头读数'] })
  assert.match(preview, /查看试渲画面/)
  assert.match(preview, /开头读数/)
})
