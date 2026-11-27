import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, ReferenceChips, ComposeContextBar
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ ReferenceChips } = await server.ssrLoadModule('/src/features/workbench/components/rightpanel/ReferenceChips.tsx'))
  ;({ ComposeContextBar } = await server.ssrLoadModule('/src/features/workbench/components/rightpanel/ComposeContextBar.tsx'))
})
after(async () => { await server?.close() })

const upload = { id: 'upload:1', role: 'context', kind: 'upload', fileId: '1', name: '产品参考图.png', label: '产品参考图.png', mimeType: 'image/png', purpose: 'visual' }
const noop = () => {}
const handlers = { onRemoveReference: noop, onLocateReference: noop, onToggleReferenceRole: noop, onUpdateReference: noop }

test('运行中列表保持可聚焦阅读，所有附件操作按钮禁用', () => {
  const html = renderToStaticMarkup(createElement(ReferenceChips, { references: [upload], locked: true, ...handlers }))
  assert.match(html, /role="region" aria-label="引用素材" tabindex="0"/)
  assert.doesNotMatch(html, /inert=/)
  const buttons = html.match(/<button\b[^>]*>/g)
  assert.equal(buttons.length, 2)
  assert.ok(buttons.every(b => /disabled=""/.test(b)), '用途、删除均不可改；静态素材名不再伪装成定位按钮')
  assert.match(html, /title="产品参考图.png"/)
})

test('空闲时附件恢复操作；目标引用不在附件条重复显示', () => {
  const html = renderToStaticMarkup(createElement(ReferenceChips, {
    references: [upload, { id: 'project:p1', role: 'target', kind: 'project', projectId: 'p1', label: '整片' }], ...handlers,
  }))
  assert.doesNotMatch(html, /disabled=""|整片/)
  assert.equal((html.match(/class="fw-ref-chip"/g) ?? []).length, 1)
})

test('锁定仅作用于目标区域，引用区域接收独立只读状态', () => {
  const element = ComposeContextBar({
    ...handlers, projectId: 'p1', references: [upload], preview: null,
    sessionDraft: { draft: {}, updateDraft: noop }, locked: true,
  })
  assert.equal(element.props.inert, undefined)
  const target = element.props.children.find(n => n?.props?.className === 'wb-compose-target')
  assert.equal(target.props.inert, true)
  const refs = element.props.children.find(n => n?.type === ReferenceChips)
  assert.equal(refs.props.locked, true)
})
