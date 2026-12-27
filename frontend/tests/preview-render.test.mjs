import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)

async function loadBundle() {
  const result = await build({
    absWorkingDir: root,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    alias: { '@': path.join(root, 'src') },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
    stdin: {
      loader: 'tsx',
      resolveDir: root,
      contents: `
        import { createElement } from 'react'
        import { renderToStaticMarkup } from 'react-dom/server'
        export { shouldInvalidatePreviewRender, toCachedPreviewVideo } from '@/features/workbench/hooks/stage/usePreviewRender'
        import { MonitorTransport } from '@/features/workbench/components/stage/MonitorTransport'
        export function renderTransport(renderPlay) {
          return renderToStaticMarkup(createElement(MonitorTransport, {
            immersive: false,
            onToggleImmersive: () => {},
            repeat: false,
            cuts: [],
            playing: false,
            onToggle: () => {},
            currentTime: 0,
            duration: 10,
            fps: 30,
            onSeek: () => {},
            renderPlay,
          }))
        }
      `,
    },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, mod, mod.exports)
  return mod.exports
}

test('toCachedPreviewVideo / shouldInvalidatePreviewRender / MonitorTransport 渲染播放状态机', async () => {
  const { toCachedPreviewVideo, shouldInvalidatePreviewRender, renderTransport } = await loadBundle()
  const urlFor = (p) => `http://127.0.0.1:8080/api${p}`
  assert.equal(toCachedPreviewVideo({
    projectId: 'p1',
    state: 'rendering',
    sourceHash: 'abc',
    progressPercent: 40,
    videoPath: null,
    durationSeconds: null,
    width: null,
    height: null,
    fps: null,
    error: null,
  }, urlFor), null)

  const cached = toCachedPreviewVideo({
    projectId: 'p1',
    state: 'ready',
    sourceHash: 'hash-1',
    progressPercent: 100,
    videoPath: '/projects/p1/preview-render/video/0123456789abcdef.mp4',
    durationSeconds: 8.5,
    width: 1280,
    height: 720,
    fps: 30,
    error: null,
  }, urlFor)

  assert.deepEqual(cached, {
    projectId: 'p1',
    sourceHash: 'hash-1',
    url: 'http://127.0.0.1:8080/api/projects/p1/preview-render/video/0123456789abcdef.mp4',
    durationSeconds: 8.5,
    width: 1280,
    height: 720,
    fps: 30,
  })

  const video = { projectId: 'p1', sourceHash: 'h1' }
  assert.equal(shouldInvalidatePreviewRender({
    active: false, video, projectId: 'p1', enabled: true, invalidationBusy: false, currentSourceHash: 'h2',
  }), false)
  assert.equal(shouldInvalidatePreviewRender({
    active: true, video, projectId: 'p1', enabled: true, invalidationBusy: false, currentSourceHash: 'h1',
  }), false)
  assert.equal(shouldInvalidatePreviewRender({
    active: true, video, projectId: 'p1', enabled: true, invalidationBusy: false, currentSourceHash: null,
  }), false)
  assert.equal(shouldInvalidatePreviewRender({
    active: true, video, projectId: 'p1', enabled: true, invalidationBusy: false, currentSourceHash: 'h2',
  }), true)
  assert.equal(shouldInvalidatePreviewRender({
    active: true, video, projectId: 'p2', enabled: true, invalidationBusy: false, currentSourceHash: 'h1',
  }), true)
  assert.equal(shouldInvalidatePreviewRender({
    active: true, video, projectId: 'p1', enabled: true, invalidationBusy: true, currentSourceHash: 'h1',
  }), true)
  assert.equal(shouldInvalidatePreviewRender({
    active: true, video, projectId: 'p1', enabled: false, invalidationBusy: false, currentSourceHash: 'h1',
  }), true)

  const idleHtml = renderTransport({ active: false, rendering: false, progressPercent: null, onClick: () => {} })
  assert.match(idleHtml, /渲染播放/)
  assert.match(idleHtml, /aria-pressed="false"/)

  const renderingHtml = renderTransport({ active: false, rendering: true, progressPercent: 62, onClick: () => {} })
  assert.match(renderingHtml, /渲染 62%/)
  assert.match(renderingHtml, /data-rendering="true"/)

  const activeHtml = renderTransport({ active: true, rendering: false, progressPercent: 100, onClick: () => {} })
  assert.match(activeHtml, /返回实时/)
  assert.match(activeHtml, /data-active="true"/)
})
