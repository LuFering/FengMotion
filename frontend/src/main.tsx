import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { initDesktopApiBase } from './api'
import App from './app/App.tsx'
import { ErrorBoundary } from './shared/components/ErrorBoundary'
import { ErrorState } from './shared/components/fm/ErrorState'

// 仅桌面壳需要等 IPC。先确定端口，再挂载会立即请求数据的子树。
function syncWindowActivity() {
  const root = document.documentElement
  const inactive = document.hidden || !document.hasFocus()
  if (inactive === (root.dataset.windowInactive === 'true')) return
  if (inactive) root.dataset.windowInactive = 'true'
  else delete root.dataset.windowInactive
  window.dispatchEvent(new Event('fm-window-activity'))
}

window.addEventListener('blur', syncWindowActivity)
window.addEventListener('focus', syncWindowActivity)
document.addEventListener('visibilitychange', syncWindowActivity)
syncWindowActivity()

async function start() {
  const styles = Array.from(document.querySelectorAll<HTMLLinkElement>('link[data-boot-style]'), link => {
    if (link.hasAttribute('data-failed')) throw new Error('启动样式不可用')
    if (link.media === 'all') return
    return new Promise<void>((resolve, reject) => {
      link.addEventListener('load', () => resolve(), { once: true })
      link.addEventListener('error', reject, { once: true })
    })
  })
  const [connected] = await Promise.all([
    window.fengmotion?.runtimeConfig ? initDesktopApiBase() : true,
    ...styles,
  ])
  if (!connected) {
    throw new Error('桌面服务地址不可用')
  }

  /* 根兜底：局部错误边界没接住的异常，至少留下说明和「重试」（重新加载），不让整页黑屏 */
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary fallback={(error) => (
        <div className="fm-root-crash">
          <ErrorState title="界面出错了" body={`页面渲染时出现异常：${error.message || '未知错误'}。点「重试」会重新加载页面。`} onRetry={() => window.location.reload()} />
        </div>
      )}>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  )
}

void start().catch(() => {
  document.documentElement.dataset.bootFailed = ''
})
