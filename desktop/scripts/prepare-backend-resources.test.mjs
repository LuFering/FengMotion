import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createRemotionRuntimePackage } from './prepare-backend-resources.mjs'

// 原生 React/GSAP 构建入口、产品组件和 CSS 的直接依赖；不靠开发机父目录偶然解析。
const NATIVE_BUILD_IMPORTS = [
  'esbuild', 'react', 'react-dom', 'gsap', 'three', 'simplex-noise', 'roughjs',
  '@tailwindcss/node', '@tailwindcss/oxide',
  'class-variance-authority', 'cn', 'media-icons', 'radix-ui',
  'tailwindcss', 'tw-animate-css', 'shadcn', '@fontsource-variable/geist',
]
const FRONTEND_PACKAGES = [...NATIVE_BUILD_IMPORTS, '@babel/core', '@babel/parser']

function frontendFixture(t) {
  const modules = mkdtempSync(path.join(os.tmpdir(), 'fengmotion-runtime-packages-'))
  t.after(() => rmSync(modules, { recursive: true, force: true }))
  const versions = {}
  FRONTEND_PACKAGES.forEach((name, index) => {
    const directory = path.join(modules, name)
    mkdirSync(directory, { recursive: true })
    versions[name] = `1.${index}.3`
    writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, version: versions[name] }))
  })
  return { modules, versions }
}

test('原生影片的 JS、Tailwind 与本地字体依赖写入运行包，并逐包锁定前端实际版本', (t) => {
  const { modules, versions } = frontendFixture(t)
  const runtime = createRemotionRuntimePackage(modules)
  assert.equal(runtime.name, 'fengmotion-remotion-runtime')
  assert.equal(runtime.private, true)
  for (const name of FRONTEND_PACKAGES) {
    assert.equal(runtime.dependencies[name], versions[name], `${name} 必须使用前端安装的精确版本`)
  }
  assert.equal(runtime.dependencies.remotion, '4.0.519')
  assert.equal(runtime.dependencies['@untitledui/icons'], '0.0.23', '旧工程图标包不依赖前端安装')
  assert.equal(runtime.dependencies['@remotion/bundler'], runtime.dependencies.remotion)
  for (const name of ['vite', '@tailwindcss/vite', 'playwright', 'typescript']) {
    assert.equal(runtime.dependencies[name], undefined, `不安装源构建未用到的 ${name}`)
  }
})

test('缺少 CSS 依赖时明确失败，不生成一个靠父目录补齐的运行包', (t) => {
  const { modules } = frontendFixture(t)
  rmSync(path.join(modules, 'tw-animate-css'), { recursive: true })
  assert.throws(() => createRemotionRuntimePackage(modules), /tw-animate-css/)
})

test('拒绝缺失或非精确的前端包版本，避免 npm 安装时漂移', (t) => {
  const { modules } = frontendFixture(t)
  for (const version of [undefined, '^4.3.3', 'latest', '']) {
    writeFileSync(path.join(modules, 'tailwindcss/package.json'), JSON.stringify({ version }))
    assert.throws(() => createRemotionRuntimePackage(modules), /tailwindcss.*缺少精确版本/)
  }
})

test('当前开发态的直接构建依赖与生成运行包版本一致', () => {
  const runtime = createRemotionRuntimePackage()
  for (const name of NATIVE_BUILD_IMPORTS) {
    const manifest = new URL(`../../frontend/node_modules/${name}/package.json`, import.meta.url)
    assert.equal(runtime.dependencies[name], JSON.parse(readFileSync(manifest, 'utf8')).version, name)
  }
})
