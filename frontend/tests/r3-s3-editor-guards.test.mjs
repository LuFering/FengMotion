// R3 · S3：编辑器分包失败退路、返回工作台先等保存落定、Remotion 用量上报兜底。
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const src = (p) => readFileSync(`${root}/src/${p}`, 'utf8')
let server
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
})
after(async () => { await server?.close() })

test('分包失败原因：浏览器英文报错换成中文并附原文；其他错误原样', async () => {
  const { editorLoadReason } = await server.ssrLoadModule('/src/features/scene-editor/model/loadError.ts')
  const chunk = editorLoadReason(new TypeError('Failed to fetch dynamically imported module: http://x/SceneEditorWorkspace.js'))
  assert.match(chunk, /^编辑器文件没有下载下来/)
  assert.match(chunk, /原始信息：Failed to fetch dynamically imported module/)
  assert.match(editorLoadReason(new TypeError('Importing a module script failed.')), /编辑器文件没有下载下来/)
  assert.equal(editorLoadReason(new Error('渲染出错')), '渲染出错')
  // 模块地址只留文件名，不把本机路径显示出来
  const local = editorLoadReason(new TypeError('Failed to fetch dynamically imported module: file:///opt/App/resources/assets/SceneEditorWorkspace-abc.js'))
  assert.match(local, /SceneEditorWorkspace-abc\.js$/)
  assert.doesNotMatch(local, /file:|\/opt\//)
  assert.doesNotMatch(editorLoadReason(new TypeError('Failed to fetch dynamically imported module: http://127.0.0.1:5173/src/x/Y.tsx?t=1')), /127\.0\.0\.1|\?t=/)
})

test('按需加载包装：错误边界包住 Suspense，重试换新的 lazy 实例，返回走 onClose', () => {
  const code = src('features/scene-editor/LazySceneEditorWorkspace.tsx')
  assert.ok(code.indexOf('<ErrorBoundary') < code.indexOf('<Suspense'), '错误边界必须在 Suspense 外层')
  assert.match(code, /const loadWorkspace = \(\) => lazy\(/, 'lazy 需由工厂函数生成')
  assert.match(code, /setWorkspace\(loadWorkspace\)[\s\S]*?reset\(\)/, '重试须先换 lazy 实例再 reset')
  assert.match(code, /场景编辑器没能加载/)
  assert.match(code, /secondary=\{\{ label: '返回工作台', onClick: props\.onClose \}\}/)
})

test('返回工作台：先等本机服务写入落定，失败交给离开拦截', () => {
  const code = src('features/scene-editor/SceneEditorWorkspace.tsx')
  const body = code.slice(code.indexOf('const requestClose'), code.indexOf('const saveState')).replace(/\/\*[\s\S]*?\*\//g, '')
  assert.match(body, /flushLocalDocuments\(\)/, '必须等待 flushLocalDocuments')
  assert.doesNotMatch(body, /documentsStatus\(\)\.error/, '不能再同步读状态做判定')
  assert.match(body, /\.then\(\(\) => \{[^}]*onClose\(\)/, '落定成功才离开')
  assert.match(body, /\.catch\([\s\S]*navigation\.request\(onClose\)/, '失败走离开拦截')
})

test('Remotion 用量上报兜底：只认窗口期内的网络失败', async () => {
  const { isUsageReportFailure } = await server.ssrLoadModule('/src/features/scene-editor/services/sceneRender.ts')
  const until = 1_000
  assert.equal(isUsageReportFailure(new TypeError('Failed to fetch'), 900, until), true)
  assert.equal(isUsageReportFailure(new Error('Request timed out after 10 seconds'), 900, until), true)
  assert.equal(isUsageReportFailure(new TypeError('NetworkError when attempting to fetch resource.'), 900, until), true)
  assert.equal(isUsageReportFailure(new TypeError('Failed to fetch'), 1_001, until), false, '窗口外不吞')
  assert.equal(isUsageReportFailure(new Error('视频已编码，但未能保存到素材库'), 900, until), false, '业务错误不吞')
  assert.equal(isUsageReportFailure('Failed to fetch', 900, until), false, '非 Error 不吞')
})

test('渲染调用不替作者声明许可：不传 licenseKey', () => {
  const code = src('features/scene-editor/services/sceneRender.ts')
  assert.doesNotMatch(code, /licenseKey\s*:/)
  assert.equal((code.match(/\.finally\(expectUsageReport\)/g) ?? []).length, 2, '两处渲染结束都要顺延兜底窗口')
})
