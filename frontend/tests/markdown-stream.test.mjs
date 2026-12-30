import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, mb, Markdown, h, render
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  mb = await server.ssrLoadModule('/src/features/chat/model/markdownBlocks.ts')
  Markdown = (await server.ssrLoadModule('/src/features/chat/components/MarkdownText.tsx')).MarkdownText
  h = (await import('react')).createElement
  render = (await import('react-dom/server')).renderToStaticMarkup
})
after(async () => { await server?.close() })

/* 在空行处切块，拼回去等于原文 */
test('splits paragraphs at blank lines', () => {
  const text = '第一段\n还是第一段\n\n第二段\n\n## 标题\n'
  const blocks = mb.splitMarkdownBlocks(text)
  assert.deepEqual(blocks, ['第一段\n还是第一段\n\n', '第二段\n\n', '## 标题\n'])
  assert.equal(blocks.join(''), text)
})

/* 代码块里的空行、宽松列表的空行都不切 */
test('keeps fences and loose lists in one block', () => {
  const fenced = '```ts\nconst a = 1\n\nconst b = 2\n```\n'
  assert.deepEqual(mb.splitMarkdownBlocks(fenced), [fenced])
  const loose = '- 甲\n\n- 乙\n\n  续写\n'
  assert.deepEqual(mb.splitMarkdownBlocks(loose), [loose])
})

/* 跨块语法（链接引用定义、脚注）整篇渲染 */
test('returns null for document-wide syntax', () => {
  assert.equal(mb.splitMarkdownBlocks('见 [文档][1]\n\n[1]: https://a.b\n'), null)
  assert.equal(mb.splitMarkdownBlocks('脚注[^1]\n'), null)
})

/* 代码块开头没有代码时先扣住；有了第一行就放出 */
test('holds back an empty code fence', () => {
  assert.equal(mb.holdBackIncomplete('说明\n```ts\n'), '说明\n')
  assert.equal(mb.holdBackIncomplete('说明\n``'), '说明\n')
  const first = '说明\n```ts\nconst a'
  assert.equal(mb.holdBackIncomplete(first), first)
})

/* 表头等分隔行写完才放；两行都写完还不是表格，按普通文字放 */
test('holds back a table header until its separator', () => {
  assert.equal(mb.holdBackIncomplete('说明\n| 甲 | 乙 |\n'), '说明\n')
  assert.equal(mb.holdBackIncomplete('说明\n| 甲 | 乙 |\n|---|-'), '说明\n')
  const table = '说明\n| 甲 | 乙 |\n|---|---|\n'
  assert.equal(mb.holdBackIncomplete(table), table)
  const pipes = '| 不是 |\n| 表格 |\n'
  assert.equal(mb.holdBackIncomplete(pipes), pipes)
})

/* 正在写的一行里没闭合的行内代码 / 加粗先扣住，闭合后整段放出；行写完就照常放 */
test('holds back unclosed inline code and bold on the open line', () => {
  assert.equal(mb.holdBackIncomplete('另有 `remotion-sce'), '另有 ')
  const closed = '另有 `visual-encoding.ts` 骨'
  assert.equal(mb.holdBackIncomplete(closed), closed)
  assert.equal(mb.holdBackIncomplete('前文\n**接下来的步骤*'), '前文\n')
  assert.equal(mb.holdBackIncomplete('前文\n*'), '前文\n')
  assert.equal(mb.holdBackIncomplete('**接下来的步骤** 好'), '**接下来的步骤** 好')
  const done = '没闭合的 ` 符号\n'
  assert.equal(mb.holdBackIncomplete(done), done)
  /* 代码块里的反引号不算 */
  const fenced = '```ts\nconst s = `a'
  assert.equal(mb.holdBackIncomplete(fenced), fenced)
})

/* 按块渲染与整篇渲染结果一致（只差根节点上的 data-streaming） */
test('block rendering matches whole rendering', () => {
  const text = '第一段 `visual-encoding.ts` 和 `remotion-scenes-Effect*`\n\n- 甲\n- 乙\n\n| 列 | 值 |\n|---|---|\n| a | 1 |\n\n最后一段\n'
  /* 整篇渲染会在顶层块之间留换行文本节点，不影响显示，比较前去掉 */
  const norm = (html) => html.replace(/>\s+</g, '><')
  const live = render(h(Markdown, { text, streaming: true })).replace(' data-streaming=""', '')
  const settled = render(h(Markdown, { text }))
  assert.equal(norm(live), norm(settled))
})

/* 行内代码、文件标签留在段落里，跟着整段淡入；不再有按句的 span */
test('inline code stays inside its paragraph', () => {
  const html = render(h(Markdown, { text: '另有 `remotion-scenes-Effect*` 和 `visual-encoding.ts` 骨架\n', streaming: true }))
  /* React 会把文件标签里图片的 preload 提到最前面，所以不锚定开头 */
  assert.match(html, /<div class="md" data-streaming=""><p>另有 <code class="md-inline-code">remotion-scenes-Effect\*<\/code>/)
  assert.match(html, /<button[^>]*class="[^"]*\bmd-file\b[^"]*"[\s\S]*<\/button> 骨架<\/p><\/div>$/)
  assert.doesNotMatch(html, /md-reveal/)
})

test('提问卡分片不露出半截标签或 JSON，代码围栏照常显示', () => {
  const lead = '还需要确认画幅。\n'
  for (const tag of ['question-form', 'ask-question']) {
    const raw = `<${tag} id="ratio">{"questions":[]}</${tag}>`
    for (let i = 1; i <= raw.length; i++) {
      assert.equal(mb.holdBackIncomplete(lead + raw.slice(0, i)), lead)
    }
    const code = '```html\n' + raw + '\n```'
    assert.equal(mb.holdBackIncomplete(code), code)
  }
})
