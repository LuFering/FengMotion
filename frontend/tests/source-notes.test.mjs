import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, sourceNotes, timelineNotes, noteText
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  sourceNotes = await server.ssrLoadModule('/src/features/workbench/model/sourceNotes.ts')
  timelineNotes = await server.ssrLoadModule('/src/features/workbench/model/timelineNotes.ts')
  noteText = await server.ssrLoadModule('/src/features/workbench/model/timelineNoteText.ts')
})
after(async () => {
  await server?.close()
})

function makeSource(overrides = {}) {
  return {
    projectId: 'p1',
    baseVersion: 2,
    sourceHash: 'worktree-hash-2',
    src: 'src/Scene.tsx:12:4',
    fileHash: 'file-hash-scene',
    description: '主标题 · 0:01.2',
    ...overrides,
  }
}

test('首条无正文或定位不完整时返回 undefined，有正文时只记前缀和定位不改正文', () => {
  const src = makeSource({ baseVersion: 0 })
  assert.equal(sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, src, ''), undefined)
  assert.equal(sourceNotes.prepareSourceNotes({ text: '已有说明', targetSnapshot: null }, src, '   \n\t '), undefined)
  assert.equal(sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, makeSource({ projectId: '' }), '改颜色'), undefined)
  assert.equal(sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, makeSource({ sourceHash: '' }), '改颜色'), undefined)
  assert.equal(sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, makeSource({ src: '' }), '改颜色'), undefined)
  assert.equal(sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, makeSource({ fileHash: '' }), '改颜色'), undefined)
  assert.equal(sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, makeSource({ baseVersion: -1 }), '改颜色'), undefined)

  const noPrefix = sourceNotes.prepareSourceNotes({ text: '   ', targetSnapshot: null }, src, '标题改大')
  assert.deepEqual(noPrefix, {
    snapshot: { entries: [src], prefix: '' },
  })
  assert.equal('text' in noPrefix, false)

  const withPrefix = sourceNotes.prepareSourceNotes({ text: '保持整体配色', targetSnapshot: null }, src, '标题改大')
  assert.deepEqual(withPrefix, {
    snapshot: { entries: [src], prefix: '保持整体配色\n' },
  })
  assert.equal('text' in withPrefix, false)
})

test('仅持久化源码定位字段，绝不带入 JSX code 或多余属性', () => {
  const firstRaw = makeSource({
    src: 'src/Scene.tsx:10:4',
    code: '<h1>不应持久化的源码</h1>',
    jsx: '<Title />',
  })
  const first = sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, firstRaw, '放大字体')
  assert.deepEqual(Object.keys(first.snapshot.entries[0]).sort(), [
    'baseVersion', 'description', 'fileHash', 'projectId', 'sourceHash', 'src',
  ])
  assert.doesNotMatch(JSON.stringify(first.snapshot), /不应持久化|<h1>|Title/)

  // 即使旧草稿被带入多余 code 字段，追加后也全部剔除
  const taintedDraft = {
    text: '放大字体',
    targetSnapshot: {
      version: 2,
      scope: 'selection',
      sourceNotes: {
        entries: [{ ...firstRaw }],
        prefix: '',
      },
    },
  }
  const secondRaw = makeSource({
    src: 'src/Scene.tsx:24:6',
    description: '副标题 · 0:02.0',
    code: '<p>同样不能持久化</p>',
  })
  const second = sourceNotes.prepareSourceNotes(taintedDraft, secondRaw, '调浅颜色', true)
  assert.equal(second.snapshot.entries.length, 2)
  for (const entry of second.snapshot.entries) {
    assert.deepEqual(Object.keys(entry).sort(), [
      'baseVersion', 'description', 'fileHash', 'projectId', 'sourceHash', 'src',
    ])
  }
  assert.doesNotMatch(JSON.stringify(second.snapshot), /不应持久化|同样不能持久化|code/)
})

test('追加复用编号逻辑：保留原前缀与首条手工修改，支持同文件同指纹、不同文件不同指纹及最多 8 条', () => {
  const firstSrc = makeSource({ src: 'src/Scene.tsx:10:4', fileHash: 'hash-scene', description: '标题' })
  const first = sourceNotes.prepareSourceNotes({ text: '整体节奏不变', targetSnapshot: null }, firstSrc, '改大一点')
  assert.equal(first.text, undefined)

  // 用户在主输入框里把首条正文手动润色后再追加第二条（同文件同指纹）
  let draft = {
    text: '整体节奏不变\n改大一点并加粗',
    targetSnapshot: { version: 2, scope: 'selection', sourceNotes: first.snapshot },
  }
  const secondSrc = makeSource({ src: 'src/Scene.tsx:28:6', fileHash: 'hash-scene', description: '副标题' })
  const second = sourceNotes.prepareSourceNotes(draft, secondSrc, '改成浅灰色', true)
  assert.equal(second.text, '整体节奏不变\n[1] 改大一点并加粗\n[2] 改成浅灰色')
  assert.equal(second.snapshot.prefix, undefined)
  assert.deepEqual(noteText.parseTimelineNoteText(second.text, 2), {
    extra: '整体节奏不变',
    instructions: ['改大一点并加粗', '改成浅灰色'],
  })

  // 不同文件允许不同 fileHash（含同名不同目录），一直追加到第 8 条
  draft = {
    text: second.text,
    targetSnapshot: { version: 2, scope: 'selection', sourceNotes: second.snapshot },
  }
  const moreSources = [
    makeSource({ src: 'src/Footer.tsx:8:2', fileHash: 'hash-footer', description: '页脚' }),
    makeSource({ src: 'src/a/Scene.tsx:10:4', fileHash: 'hash-a-scene', description: '分镜 A' }),
    makeSource({ src: 'src/b/Scene.tsx:10:4', fileHash: 'hash-b-scene', description: '分镜 B' }),
    makeSource({ src: 'src/Footer.tsx:16:4', fileHash: 'hash-footer', description: '页脚副文' }),
    makeSource({ src: 'src/Badge.tsx:5:3', fileHash: 'hash-badge', description: '角标' }),
    makeSource({ src: 'src/Intro.tsx:18:2', fileHash: 'hash-intro', description: '开场卡' }),
  ]
  for (let i = 0; i < moreSources.length; i++) {
    const res = sourceNotes.prepareSourceNotes(draft, moreSources[i], `第 ${i + 3} 处修改`, true)
    assert.equal(res.snapshot.entries.length, i + 3)
    draft = {
      text: res.text,
      targetSnapshot: { version: 2, scope: 'selection', sourceNotes: res.snapshot },
    }
  }
  assert.equal(draft.targetSnapshot.sourceNotes.entries.length, 8)
  const parsed8 = noteText.parseTimelineNoteText(draft.text, 8)
  assert.equal(parsed8.extra, '整体节奏不变')
  assert.equal(parsed8.instructions.length, 8)
  assert.equal(parsed8.instructions[0], '改大一点并加粗')
  assert.equal(parsed8.instructions[7], '第 8 处修改')

  // 第 9 条拒绝
  assert.throws(
    () => sourceNotes.prepareSourceNotes(
      draft,
      makeSource({ src: 'src/Extra.tsx:1:1', fileHash: 'hash-extra' }),
      '第九处修改',
      true,
    ),
    /最多.*8/,
  )
})

test('追加拒绝跨项目、跨版本、跨 sourceHash、缺少前序批注或 snapshot 版本不匹配', () => {
  const firstSrc = makeSource({ src: 'src/Scene.tsx:10:4' })
  const first = sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, firstSrc, '首条修改')
  const secondSrc = makeSource({ src: 'src/Scene.tsx:22:4' })
  const draft = {
    text: '首条修改',
    targetSnapshot: { version: 2, scope: 'selection', sourceNotes: first.snapshot },
  }

  assert.throws(() => sourceNotes.prepareSourceNotes({ text: '首条修改', targetSnapshot: null }, secondSrc, '追加', true), /同一项目|同一版本/)
  assert.throws(() => sourceNotes.prepareSourceNotes({ text: '首条修改', targetSnapshot: { version: 2, scope: 'selection' } }, secondSrc, '追加', true), /同一项目|同一版本/)
  assert.throws(() => sourceNotes.prepareSourceNotes(draft, makeSource({ src: 'src/Scene.tsx:22:4', projectId: 'p2' }), '追加', true), /同一项目|同一版本/)
  assert.throws(() => sourceNotes.prepareSourceNotes(draft, makeSource({ src: 'src/Scene.tsx:22:4', baseVersion: 3 }), '追加', true), /同一项目|同一版本/)
  assert.throws(() => sourceNotes.prepareSourceNotes(draft, makeSource({ src: 'src/Scene.tsx:22:4', sourceHash: 'other-hash' }), '追加', true), /同一项目|同一版本/)
  assert.throws(() => sourceNotes.prepareSourceNotes({
    text: '首条修改',
    targetSnapshot: { version: 3, scope: 'selection', sourceNotes: first.snapshot },
  }, secondSrc, '追加', true), /同一项目|同一版本/)
  assert.throws(() => sourceNotes.prepareSourceNotes({
    text: '首条修改',
    targetSnapshot: { version: null, scope: 'selection', sourceNotes: first.snapshot },
  }, secondSrc, '追加', true), /同一项目|同一版本/)
})

test('追加拒绝重复 src、同一文件指纹不一致与空要求', () => {
  const firstSrc = makeSource({ src: 'src/Scene.tsx:10:4', fileHash: 'hash-v1' })
  const first = sourceNotes.prepareSourceNotes({ text: '', targetSnapshot: null }, firstSrc, '首条修改')
  const draft = {
    text: '首条修改',
    targetSnapshot: { version: 2, scope: 'selection', sourceNotes: first.snapshot },
  }

  // 重复 src
  assert.throws(
    () => sourceNotes.prepareSourceNotes(draft, makeSource({ src: 'src/Scene.tsx:10:4', fileHash: 'hash-v1' }), '再改一次', true),
    /已有批注/,
  )

  // 同一文件不同位置但文件指纹不一致
  assert.throws(
    () => sourceNotes.prepareSourceNotes(draft, makeSource({ src: 'src/Scene.tsx:45:8', fileHash: 'hash-v2' }), '改第二处', true),
    /文件已变化/,
  )

  // 空要求 / 仅空白要求
  assert.throws(
    () => sourceNotes.prepareSourceNotes(draft, makeSource({ src: 'src/Scene.tsx:45:8', fileHash: 'hash-v1' }), '', true),
    /修改要求/,
  )
  assert.throws(
    () => sourceNotes.prepareSourceNotes(draft, makeSource({ src: 'src/Scene.tsx:45:8', fileHash: 'hash-v1' }), '  \n\t  ', true),
    /修改要求/,
  )
})

test('编号、前缀破坏或超长正文时抛简短中文 Error', () => {
  const firstSrc = makeSource({ src: 'src/Scene.tsx:10:4' })
  const first = sourceNotes.prepareSourceNotes({ text: '总要求', targetSnapshot: null }, firstSrc, '第一条')
  const secondSrc = makeSource({ src: 'src/Scene.tsx:20:4' })
  const thirdSrc = makeSource({ src: 'src/Scene.tsx:30:4' })

  // 首条前的前缀被改坏
  assert.throws(
    () => sourceNotes.prepareSourceNotes(
      { text: '改过的总要求\n第一条', targetSnapshot: { version: 2, scope: 'selection', sourceNotes: first.snapshot } },
      secondSrc,
      '第二条',
      true,
    ),
    /原文已变化/,
  )

  // 首条正文被清空
  assert.throws(
    () => sourceNotes.prepareSourceNotes(
      { text: '总要求\n   ', targetSnapshot: { version: 2, scope: 'selection', sourceNotes: first.snapshot } },
      secondSrc,
      '第二条',
      true,
    ),
    new RegExp(timelineNotes.NOTE_FORMAT_ERROR.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  )

  // 追加第三条时已有编号损坏（缺号/乱序/前导零/额外编号/超 2000 字）
  const two = sourceNotes.prepareSourceNotes(
    { text: '总要求\n第一条', targetSnapshot: { version: 2, scope: 'selection', sourceNotes: first.snapshot } },
    secondSrc,
    '第二条',
    true,
  )
  const snap2 = { version: 2, scope: 'selection', sourceNotes: two.snapshot }
  for (const badText of [
    '[1] 只有第一条',
    '[2] 颠倒二\n[1] 颠倒一',
    '[01] 前导零\n[2] 第二条',
    '[1] 第一条\n[2]   ',
    '把编号全删了',
  ]) {
    assert.throws(
      () => sourceNotes.prepareSourceNotes({ text: badText, targetSnapshot: snap2 }, thirdSrc, '第三条', true),
      /\[编号\]/,
    )
  }

  // 新指令里夹带额外编号行或超过 2000 字
  assert.throws(
    () => sourceNotes.prepareSourceNotes({ text: two.text, targetSnapshot: snap2 }, thirdSrc, '第三条\n[4] 伪造第四条', true),
    /\[编号\]/,
  )
  assert.throws(
    () => sourceNotes.prepareSourceNotes({ text: two.text, targetSnapshot: snap2 }, thirdSrc, '字'.repeat(2001), true),
    /2000/,
  )
})

test('共用编号纯函数保持时间线批注原有行为', () => {
  assert.equal(timelineNotes.initialNotePrefix(''), '')
  assert.equal(timelineNotes.initialNotePrefix('  \n '), '')
  assert.equal(timelineNotes.initialNotePrefix('保留节奏'), '保留节奏\n')
  assert.equal(
    timelineNotes.appendNumberedNote('保留节奏\n调低亮度', 1, '保留节奏\n', '淡入'),
    '保留节奏\n[1] 调低亮度\n[2] 淡入',
  )

  const refA = { id: 'preview:a', role: 'target', source: { projectId: 'p', visualId: 'v' }, timeSeconds: 0, endTimeSeconds: 1 }
  const refB = { ...refA, id: 'preview:b', timeSeconds: 1, endTimeSeconds: 2 }
  const first = timelineNotes.prepareTimelineNotes({ text: '保留节奏', targetSnapshot: null }, refA, 2, 'hash', '提高亮度')
  assert.deepEqual(first, { snapshot: { sourceHash: 'hash', entries: [refA], prefix: '保留节奏\n' } })
  const draft = { text: '保留节奏\n调低亮度', targetSnapshot: { version: 2, timelineNotes: first.snapshot } }
  const appended = timelineNotes.prepareTimelineNotes(draft, refB, 2, 'hash', '淡入', true)
  assert.equal(appended.text, '保留节奏\n[1] 调低亮度\n[2] 淡入')
  assert.deepEqual(appended.snapshot.entries, [refA, refB])
  assert.throws(() => timelineNotes.prepareTimelineNotes(draft, refB, 2, 'hash', '   ', true), /修改要求/)
})
