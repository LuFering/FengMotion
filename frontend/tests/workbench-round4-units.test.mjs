import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { readFile } from 'node:fs/promises'

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
test.after(() => server.close())

const { SceneVersionPanel } = await server.ssrLoadModule('/src/features/workbench/components/SceneVersionPanel.tsx')
const { TooltipProvider } = await server.ssrLoadModule('/src/shared/ui/tooltip.tsx')
const { WorkbenchPreviewCompare } = await server.ssrLoadModule('/src/features/workbench/components/WorkbenchPreviewCompare.tsx')

const sampleVersions = [
  {
    version: 2,
    createdAt: '2026-12-24T10:00:00Z',
    prompt: '调亮开场画面并加快字幕节奏',
    editSummary: '调亮开场画面',
    artifactPath: 'renders/v2.mp4',
    source: 'create',
    film: { kind: 'project-render', sourceSnapshot: 'snap-2', sourceHash: 'files=2;sha256=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
  },
  {
    version: 1,
    createdAt: '2026-12-24T09:00:00Z',
    prompt: '初始清晨咖啡短片',
    editSummary: '初始版本',
    artifactPath: 'renders/v1.mp4',
    source: 'create',
    film: { kind: 'project-render', sourceSnapshot: 'snap-1', sourceHash: 'files=2;sha256=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
  },
]

test('SceneVersionPanel：当前版本与历史版本均暴露操作菜单入口，对比入口是勾选两版', async () => {
  const html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(SceneVersionPanel, {
    projectId: 'p4',
    projectName: '测试短片',
    scene: { projectId: 'p4', initialized: true, version: 2 },
    versions: {
      versions: sampleVersions,
      loading: false,
      loadError: null,
      restoring: null,
      failure: null,
      lastRestored: null,
      refresh: async () => {},
      restore: async () => true,
      clearFailure: () => {},
    },
    viewedVersion: 2,
    dirtyDraft: true,
    onView() {},
    onCompare() {},
  })))
  assert.match(html, /2 个版本/)
  assert.match(html, /成片版本/)
  assert.match(html, /执行日志/)
  assert.match(html, /工作稿有未出片改动/)
  assert.match(html, /查看对话改动/)
  assert.match(html, /勾选两版对比/)
  assert.match(html, /v2 更多操作/, '当前版本也应提供更多菜单以直接下载该版')
  assert.match(html, /v1 更多操作/)
  assert.match(html, /aria-label="勾选对比 v1"/, '对比只留一种：勾选两版')
  assert.match(html, /aria-label="勾选对比 v2"/)
  assert.doesNotMatch(html, /与当前版本对比/)
  const panelSource = await readFile(new URL('../src/features/workbench/components/SceneVersionPanel.tsx', import.meta.url), 'utf8')
  assert.match(panelSource, /'kind' in item.film && item.film.kind === 'project-render'/)
  assert.match(panelSource, /item.film.sourceSnapshot && item.film.sourceHash/)
  assert.ok(panelSource.includes('源码只读预览 v{item.version}'), '菜单项应标明正在预览的版本')
})

test('SceneVersionPanel：没有可验证源码快照时不展示历史源码预览', async () => {
  renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(SceneVersionPanel, {
    projectId: 'p4',
    scene: { projectId: 'p4', initialized: true, version: 3 },
    versions: {
      versions: [{ ...sampleVersions[0], version: 3, film: { kind: 'project-render', sourceSnapshot: 'snap-3' } }, { ...sampleVersions[1], film: { kind: 'project-render', sourceSnapshot: 'snap-1', sourceHash: '' } }],
      loading: false, loadError: null, restoring: null, failure: null, lastRestored: null,
      refresh: async () => {}, restore: async () => true, clearFailure: () => {},
    },
    onView() {},
  })))
  const panelSource = await readFile(new URL('../src/features/workbench/components/SceneVersionPanel.tsx', import.meta.url), 'utf8')
  assert.match(panelSource, /sourceSnapshot && item.film.sourceHash/, '入口需要快照与指纹均存在')
})

test('WorkbenchPreviewCompare：渲染精炼版本引用按钮与自定义对比滑块', () => {
  const left = {
    id: 'scene:1', name: '初版', tierLabel: '版本 v1', tier: 'final', media: 'video',
    file: '/renders/v1.mp4', runId: '', artifactId: 'renders/v1.mp4', workflowId: '',
    createdAt: '', artifactKind: 'render', stale: false, revision: 1, origin: 'scene',
  }
  const right = {
    id: 'scene:2', name: '二版', tierLabel: '版本 v2', tier: 'final', media: 'video',
    file: '/renders/v2.mp4', runId: '', artifactId: 'renders/v2.mp4', workflowId: '',
    createdAt: '', artifactKind: 'render', stale: false, revision: 2, origin: 'scene',
  }
  const html = renderToStaticMarkup(React.createElement(WorkbenchPreviewCompare, {
    left,
    right,
    focused: false,
    onClose() {},
    onFocus() {},
    onDiscuss() {},
  }))
  assert.match(html, /引用 v1 提意见/)
  assert.match(html, /引用 v2 提意见/)
  assert.match(html, /role="slider"/)
  assert.match(html, /aria-label="同步对比时间"/)
  assert.doesNotMatch(html, /type="range"/, '不应再输出裸原生 range 滑块')
})
