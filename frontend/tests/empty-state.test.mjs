import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, EmptyState, ErrorState, NoticeBanner
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
  })
  const load = async (name) => (await server.ssrLoadModule(`/src/shared/components/fm/${name}.tsx`))[name]
  EmptyState = await load('EmptyState')
  ErrorState = await load('ErrorState')
  NoticeBanner = await load('NoticeBanner')
})
after(async () => { await server?.close() })
const render = (component, props) => renderToStaticMarkup(createElement(component, props))

test('空态保留原有图标及状态播报，异常以标题和原因告知，未传动作时不显示按钮', () => {
  assert.match(render(EmptyState, { icon: 'film', title: '暂无素材' }), /fm-state-empty.*role="status".*<svg.*暂无素材/)
  assert.match(render(EmptyState, { tone: 'warn', title: '请核对' }), /fm-state-warn.*role="alert".*请核对/)
  const error = render(ErrorState, { title: '列表读取失败', body: '服务未启动' })
  assert.match(error, /fm-state-error.*role="alert".*<svg.*列表读取失败.*服务未启动/)
  assert.doesNotMatch(error, /<button/)
})

test('错误页提供主次操作，重试与退出都保留无障碍文字', () => {
  const html = render(ErrorState, { onRetry() {}, secondary: { label: '返回工作台', onClick() {} } })
  assert.match(html, /data-variant="default".*重试.*data-variant="ghost".*返回工作台/)
})

test('保存通知按语义播报，悬浮告警将副本、原因、次操作及重试分开显示', () => {
  assert.match(render(NoticeBanner, { tone: 'info', title: '正在保存' }), /fm-notice-inline.*role="status"/)
  const html = render(NoticeBanner, {
    variant: 'floating', tone: 'warn', title: '同步未完成', meta: '副本已保留', body: '无法连接',
    secondary: { label: '导出副本', onClick() {} }, action: { label: '重新核对', disabled: true, onClick() {} },
  })
  assert.match(html, /fm-notice-floating.*role="alert".*同步未完成.*fm-notice-meta.*副本已保留.*fm-notice-body.*无法连接/)
  assert.match(html, /data-variant="ghost".*导出副本.*data-variant="default".*disabled="".*重新核对/)
})

test('离线通知收起后仍可重试，详情关联可访问的展开控件', () => {
  const html = render(NoticeBanner, {
    variant: 'floating', collapsible: true, tone: 'warn', title: '同步未完成', body: '无法连接',
    secondary: { label: '导出副本', onClick() {} }, action: { label: '重新核对', onClick() {} },
  })
  const id = html.match(/aria-controls="([^"]+)"/)?.[1]
  assert.ok(id && html.includes('id="' + id + '"'))
  assert.match(html, /aria-expanded="false".*hidden="".*无法连接.*重新核对/)
  assert.doesNotMatch(html, /导出副本/)
})
