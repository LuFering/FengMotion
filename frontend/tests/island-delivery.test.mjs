import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let vite, delivery
before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  delivery = await vite.ssrLoadModule('/src/app/islandDelivery.ts')
})
after(() => vite?.close())

test('完整 GitHub 仓库链接进入导入地址步，无需先打开项目', () => {
  const targets = []
  const receive = value => delivery.openIslandRepository(value, target => targets.push(target))
  for (const url of ['https://github.com/team/notes', 'https://github.com/team/notes.git', 'https://github.com/team/notes/tree/main/docs']) {
    assert.equal(receive(' ' + url + '\n'), true)
    assert.deepEqual(targets.at(-1), { projectId: null, repository: url, destination: 'methods' })
  }
  for (const text of ['team/notes', 'https://github.com.evil/team/notes', 'https://github.com/team/notes/issues', '这里有 https://github.com/team/notes', 'https://github.com/team/notes/tree/main/a\nb', 'https://github.com/team/notes/tree/main/../secret']) {
    assert.equal(receive(text), false)
  }
  assert.equal(targets.length, 3)
})

test('链接优先读取 URI；正文、应用内素材、文件拖放互不抢占', () => {
  const values = { 'text/uri-list': '# web\nhttps://github.com/team/notes\r\n', 'text/plain': '示例说明' }
  assert.equal(delivery.transferText({ getData: key => values[key] }), 'https://github.com/team/notes')
  assert.equal(delivery.textTransfer({ types: Object.keys(values) }), true)
  assert.equal(delivery.textTransfer({ types: ['text/plain', 'text/html'] }), true)
  assert.equal(delivery.textTransfer({ types: ['application/x-fm-asset-ids', 'text/plain'] }), false)
  assert.equal(delivery.textTransfer({ types: ['Files', 'text/plain'] }), false)
})

test('系统 MIME 留空也可识别字幕、媒体，不把其他文件误送小字', () => {
  for (const [name, expected] of [['a.SRT', 'subtitle'], ['a.vtt', 'subtitle'], ['a.mp4', 'media'], ['a.wav', 'media'], ['a.WEBP', 'media'], ['a.srt.txt', 'unsupported']]) {
    assert.equal(delivery.fileKind({ name, type: '' }), expected)
  }
})

test('字幕提取去除序号、样式、注释和时间轴，保留多行正文', () => {
  const srt = '\uFEFF1\r\n00:00:00,100 --> 00:00:03,000\r\n第一行\r\n第二行\r\n\r\n2\r\n00:00:03,000 --> 00:00:05,000\r\n<i>末句</i>'
  const vtt = 'WEBVTT\n\nNOTE 幕后\n00:00.100 --> 00:02.000\n注释\n\nintro\n00:02.000 --> 00:04.000 align:start\n<v 讲者>第一行\n第二行\n\n00:04.000 --> 00:05.000\n末句'
  for (const source of [srt, vtt]) assert.equal(delivery.subtitleText(source), '第一行\n第二行\n末句')
  assert.equal(delivery.subtitleText('WEBVTT\n\n无时间轴'), '')
})
