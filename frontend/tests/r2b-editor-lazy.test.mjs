// R2-B：工作台静态引用的纯数据函数不能连带 remotion 运行时；编辑器有按需加载入口。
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

const staticImports = (code) => [...code.matchAll(/^import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1])

test('sceneRender / sceneEditorService / documentStore 不静态引入 remotion 或合成组件', () => {
  for (const file of ['features/scene-editor/services/sceneRender.ts', 'features/scene-editor/services/sceneEditorService.ts', 'features/scene-editor/services/documentStore.ts']) {
    const bad = staticImports(src(file)).filter((s) => /remotion|mediabunny|SceneComposition|NativeScenePreview/.test(s))
    assert.deepEqual(bad, [], `${file} 静态引入了 ${bad.join(', ')}`)
  }
})

test('加载 sceneRender 的模块图里没有 remotion 运行时', async () => {
  const mod = await server.ssrLoadModule('/src/features/scene-editor/services/sceneRender.ts')
  assert.equal(typeof mod.readEditorRenders, 'function')
  assert.equal(typeof mod.editorRenderVisuals, 'function')
  assert.equal(typeof mod.renderScene, 'function')
  const ids = [...server.moduleGraph.idToModuleMap.keys()]
  const leaked = ids.filter((id) => /node_modules\/(remotion|@remotion|mediabunny)\//.test(id))
  assert.deepEqual(leaked, [], `模块图混入了：${leaked.slice(0, 3).join(', ')}`)
})

test('sceneEditorService 原导出名保留', async () => {
  const mod = await server.ssrLoadModule('/src/features/scene-editor/services/sceneEditorService.ts')
  for (const name of ['readDocuments', 'readDocumentsVersion', 'saveDocument', 'resolveDocument', 'loadManifest']) assert.equal(typeof mod[name], 'function', name)
})

test('懒加载入口与原组件 Props 一致、按需 import', () => {
  const code = src('features/scene-editor/LazySceneEditorWorkspace.tsx')
  assert.match(code, /lazy\(\(\) => import\('\.\/SceneEditorWorkspace'\)/)
  assert.match(code, /ComponentProps<typeof Eager>/)
  assert.doesNotMatch(code, /^import \{ SceneEditorWorkspace \}/m)
})

test('编辑器面向用户的文案不出现裸技术名 Remotion', () => {
  const files = ['features/scene-editor/components/SceneMain.tsx', 'features/scene-editor/SceneEditorWorkspace.tsx', 'features/scene-editor/model/document.ts']
  for (const file of files) {
    const text = src(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    const hits = [...text.matchAll(/['"`>][^'"`<]*Remotion[^'"`<]*['"`<]/g)].map((m) => m[0])
    assert.deepEqual(hits, [], `${file}: ${hits.join(' | ')}`)
  }
})
