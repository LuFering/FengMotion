import { lazy, Suspense, useState, useRef, useLayoutEffect, type ComponentType, type ReactNode } from 'react'
import { ErrorBoundary } from './ErrorBoundary'
import { ErrorState } from './fm/ErrorState'

/**
 * 预取只下载视图代码，不挂载页面或读取业务数据。首次打开复用在途请求，
 * 已就绪时直接渲染。失败的 Promise 和 React.lazy 实例都不能复用。
 */
export function lazyView<P>(
  name: string,
  load: () => Promise<(props: P) => ReactNode>,
  pending: ReactNode,
  frame?: (props: NoInfer<P> & object, content: ReactNode) => ReactNode,
) {
  let request: Promise<{ default: ComponentType<P> }> | undefined
  let loaded: ComponentType<P> | undefined
  function read() {
    return request ??= load().then(component => {
      loaded = component
      return { default: component }
    }).catch(error => {
      request = undefined
      throw error
    })
  }
  const create = () => loaded ?? lazy(read)

  // 与内容一起提交。若用户已经把焦点移到了其他区域，保留其选择。
  function RestoreFocus({ takeRegion }: { takeRegion: () => HTMLElement | null }) {
    useLayoutEffect(() => {
      const parent = takeRegion()
      if (!parent?.isConnected || document.activeElement !== document.body) return
      const controls = parent.querySelectorAll<HTMLElement>('button:enabled, a[href], input:enabled, [tabindex="0"]')
      Array.from(controls).find(el => el.getClientRects().length && !el.closest('[inert]'))?.focus({ preventScroll: true })
    }, [takeRegion])
    return null
  }

  function View(props: P & object) {
    // Suspense 在内部，首次挂起时外层持有的 lazy 实例仍会保留。
    const [Content, setContent] = useState(create)
    const region = useRef<HTMLElement | null>(null)
    const wrap = (node: ReactNode) => frame ? frame(props, node) : node
    return (
      <ErrorBoundary fallback={(_, reset) => wrap(
        <ErrorState title={name + '未能打开'} body="请重试。如果仍然无法打开，请保存其他工作后重新加载应用。"
          onRetry={() => {
            const active = document.activeElement
            region.current = active?.matches(':focus-visible') ? active.closest('.fm-state-error')?.parentElement ?? null : null
            setContent(create)
            reset()
          }} />,
      )}>
        <Suspense fallback={wrap(pending)}>
          <Content {...props} />
          <RestoreFocus takeRegion={() => {
            const parent = region.current
            region.current = null
            return parent
          }} />
        </Suspense>
      </ErrorBoundary>
    )
  }

  View.preload = () => { void read().catch(() => { /* 正式进入时重新请求 */ }) }
  return View
}
