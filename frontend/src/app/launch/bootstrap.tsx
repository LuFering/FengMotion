import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { loadSettings } from '@/features/settings/model/settings-model'
import { isDesktopShell } from '@/shared/lib/desktopBridge'
import { ErrorBoundary } from '@/shared/components/ErrorBoundary'
import { ErrorState } from '@/shared/components/fm/ErrorState'
import { LaunchIntro } from './LaunchIntro'
import { launchTheme, shouldPlayIntro, type Readiness } from './state'

function consumeIntro(desktop: boolean) {
  const url = new URL(location.href)
  const replay = url.searchParams.get('intro') === '1'
  if (replay) {
    url.searchParams.delete('intro')
    history.replaceState(history.state, '', url)
  }
  let seen = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload'
  if (desktop) {
    try {
      seen ||= !!sessionStorage.getItem('fengmotion:intro')
      sessionStorage.setItem('fengmotion:intro', '1')
    } catch { /* 禁用存储时使用导航类型 */ }
  }
  return shouldPlayIntro(desktop, replay, seen)
}

export function bootstrap(root: HTMLElement) {
  const desktop = isDesktopShell()
  const play = consumeIntro(desktop)
  const settings = loadSettings()
  const html = document.documentElement
  html.dataset.theme = launchTheme(settings, matchMedia('(prefers-color-scheme: dark)').matches)
  if (settings.reduceMotion) html.dataset.motion = 'reduce'

  // 启动层独立于业务根节点，可在整个首页 inert 时继续响应键盘，并在交接后完全卸载。
  const host = document.createElement('div')
  let intro: ReturnType<typeof createRoot> | undefined
  let status: Readiness = desktop ? 'backend' : 'page'
  const finish = () => {
    root.inert = false
    intro?.unmount()
    host.remove()
    intro = undefined
  }
  const show = () => {
    if (!intro) {
      root.inert = true
      document.body.appendChild(host)
      intro = createRoot(host, { identifierPrefix: 'launch-' })
    }
    intro.render(<LaunchIntro play={play} readiness={status} onFinish={finish} />)
  }
  if (play) show()
  // 重载通常立刻可用。仅在端口仍未返回时才补上静态等待页。
  const pending = desktop && !play ? window.setTimeout(show, 1000) : undefined
  const ready = () => {
    if (status !== 'page') return
    status = 'ready'
    if (intro) show()
  }

  // 并行下载页面和获取动态端口，禁止任何业务 hook 在 API 客户端安装前发请求。
  const runtime = desktop ? import('@/api').then(async ({ initDesktopApiBase }) => {
    if (!await initDesktopApiBase()) throw new Error('本地服务未就绪')
    clearTimeout(pending)
    if (status === 'failed') return
    status = 'page'
    if (intro) show()
  }) : undefined

  void Promise.all([import('../App'), runtime]).then(([{ default: App }]) => {
    createRoot(root).render(
      <StrictMode>
        <ErrorBoundary onError={() => queueMicrotask(finish)} fallback={(error) => (
          <div className="fm-root-crash">
            <ErrorState title="界面出错了" body={`页面渲染时出现异常：${error.message || '未知错误'}。点「重试」会重新加载页面。`} onRetry={() => window.location.reload()} />
          </div>
        )}>
          <App onReady={intro ? ready : undefined} />
        </ErrorBoundary>
      </StrictMode>,
    )
  }).catch(() => {
    clearTimeout(pending)
    status = 'failed'
    show()
  })
}
