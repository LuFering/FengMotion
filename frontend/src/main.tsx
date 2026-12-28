import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './app/App.tsx'
import { ErrorBoundary } from './shared/components/ErrorBoundary'
import { ErrorState } from './shared/components/fm/ErrorState'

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
