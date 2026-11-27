import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeRenderError } from '../../remotion/render-shared.mjs'

/* 第九轮 F1：出片前检查回灌给 Agent 的报错 —— 一句错误 + 出错文件行，不带本机绝对路径。 */

const work = '/tmp/fm-render-abc123'

test('取第一帧在工程里的还原位置（跳过依赖），路径相对工程目录', () => {
  const error = Object.assign(new Error("Cannot access 'Hatch' before initialization"), {
    symbolicatedStackFrames: [
      { originalFileName: 'webpack://x/./node_modules/remotion/dist/index.js', originalLineNumber: 3 },
      { originalFileName: `${work}/src/Scene.tsx`, originalLineNumber: 12 },
    ],
  })
  const text = describeRenderError(error, work)
  assert.equal(text, "Cannot access 'Hatch' before initialization（位置：src/Scene.tsx 第 12 行）")
  assert.ok(!text.includes('/tmp/'))
})

test('没有还原帧时从原始栈里找工程文件', () => {
  const error = new Error('boom')
  error.stack = `Error: boom\n    at x (${work}/node_modules/react/index.js:5:1)\n    at Main (${work}/src/Main.tsx:40:7)`
  assert.equal(describeRenderError(error, work), 'boom（位置：src/Main.tsx 第 40 行）')
})

test('找不到工程内位置：只给错误本身；多行消息压到三行以内', () => {
  const error = new Error('line1\nline2\n\nline3\nline4')
  error.stack = 'Error: line1\n    at http://localhost:3000/bundle.js:1:1'
  assert.equal(describeRenderError(error, work), 'line1 line2 line3')
  assert.equal(describeRenderError(null, work), '渲染失败')
})

test('选合成时 TDZ 报错没有栈：按名字回源码找声明行（跳过依赖与点目录）', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fm-tdz-'))
  try {
    mkdirSync(path.join(dir, 'src'))
    mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true })
    writeFileSync(path.join(dir, 'node_modules', 'x', 'a.js'), 'const Hatch = 1\n')
    writeFileSync(path.join(dir, 'src', 'Scene.tsx'), 'import React from "react"\nconst LAYERS = [Hatch]\n\nconst Hatch = () => null\n')
    const error = new Error("Cannot access 'Hatch' before initialization")
    error.stack = "ReferenceError: Cannot access 'Hatch' before initialization"
    assert.equal(describeRenderError(error, dir),
      "Cannot access 'Hatch' before initialization（位置：src/Scene.tsx 第 4 行声明了 Hatch，但在这之前就被用到）")
    assert.equal(describeRenderError(new Error("Cannot access 'Nope' before initialization"), dir), "Cannot access 'Nope' before initialization")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
