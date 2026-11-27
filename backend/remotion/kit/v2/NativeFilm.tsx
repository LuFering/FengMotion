import {useCallback, useEffect, useId, useMemo, useRef, useState} from 'react'
import {AbsoluteFill, cancelRender, continueRender, delayRender, staticFile, useRemotionEnvironment, useVideoConfig} from 'remotion'
import {useFilmFrame} from './film'
import {buildNativePageDocument, nativeStaticUrl, type NativePageHandler, type NativePageTimeUnit} from './native-page-bridge'

const PROTOCOL = '__fengmotionNativeFilm'
const EMPTY_ASSET_ORIGINS: string[] = []

export type NativeFilmProps = {
  /** HTML 位于 public/native/ 下的相对路径，例如 `native/music-mv/index.html`。 */
  src: string
  /** 默认直接调用 window.renderAt(tMs)；只有明确适配 window.seek(tMs) 时选 `seek`。 */
  handler?: NativePageHandler
  /** 原生页面 handler 的时间单位。默认毫秒；已知源页面以秒计时，必须显式设为 `seconds`。 */
  timeUnit?: NativePageTimeUnit
  /** HTML 页面加载静态脚本、字体、图片、媒体所需的额外 http(s) origin；API fetch 仍被 CSP 阻挡。 */
  assetOrigins?: string[]
  /** 页面适配器源码字符串；可从 src/native/*.ts 导入，注入到隔离 iframe 的 body 尾部。 */
  adapterScript?: string
  /** 等待页面 handler 就绪的最长时间，默认 15000ms。 */
  readyTimeoutMs?: number
  /** 每帧等待异步 seek 与浏览器绘制完成的最长时间，默认 15000ms。 */
  seekTimeoutMs?: number
  title?: string
}

type PendingSeek = {resolve: () => void; reject: (error: Error) => void}
type SeekTicket = {promise: Promise<void>; cancel: (error: Error) => void}

function nativePublicPath(value: string): string {
  const normalized = value.replace(/^\/+/, '')
  const parts = normalized.split('/')
  if (!normalized.startsWith('native/') || parts.some((part) => part === '..' || part === '.' || part === '')) {
    throw new Error('NativeFilm src 必须是 public/native/ 下的相对路径，例如 native/music-mv/index.html')
  }
  return normalized
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

function NativeFilmFrameSeek({
  ready,
  frame,
  fps,
  timeoutMs,
  requestSeek,
  nextRequestId,
}: {
  ready: boolean
  frame: number
  fps: number
  timeoutMs: number
  requestSeek: (id: string, tMs: number) => SeekTicket
  nextRequestId: () => string
}) {
  const tMs = frame / fps * 1000
  const [handle] = useState(() => delayRender(`等待 NativeFilm ${Math.round(tMs)}ms 完成确定绘制`, {
    timeoutInMilliseconds: timeoutMs + 5000,
  }))
  const settled = useRef(false)
  const settle = useCallback(() => {
    if (settled.current) return
    settled.current = true
    continueRender(handle)
  }, [handle])

  useEffect(() => {
    if (!ready) return
    const id = nextRequestId()
    const ticket = requestSeek(id, tMs)
    let active = true
    const timeout = window.setTimeout(() => {
      ticket.cancel(new Error(`NativeFilm seek 超时：${Math.round(tMs)}ms 在 ${timeoutMs}ms 内没有完成`))
    }, timeoutMs)
    ticket.promise.then(() => {
      if (!active) return
      window.clearTimeout(timeout)
      settle()
    }).catch((error: unknown) => {
      if (!active) return
      window.clearTimeout(timeout)
      settle()
      cancelRender(asError(error))
    })

    return () => {
      active = false
      window.clearTimeout(timeout)
      ticket.cancel(new Error('NativeFilm 当前帧已被后续帧取代'))
      settle()
    }
  }, [nextRequestId, ready, requestSeek, settle, tMs, timeoutMs])

  useEffect(() => () => settle(), [settle])
  return null
}

/**
 * 把原生 HTML / Canvas / DOM 页面包进 Composition。
 * 页面不会获得 FengMotion 主窗口的同源存储；network connect 被 CSP 关闭。
 * 每帧都会等待页面显式完成 renderAt(tMs) / seek(tMs)，并等待两次 requestAnimationFrame 绘制。
 */
export function NativeFilm({
  src,
  handler = 'renderAt',
  timeUnit = 'milliseconds',
  assetOrigins = EMPTY_ASSET_ORIGINS,
  adapterScript,
  readyTimeoutMs = 15000,
  seekTimeoutMs = 15000,
  title = 'Native film frame',
}: NativeFilmProps) {
  const nativePath = nativePublicPath(src)
  if (!Number.isFinite(readyTimeoutMs) || readyTimeoutMs < 100) throw new Error('NativeFilm readyTimeoutMs 必须是至少 100ms 的有限数字')
  if (!Number.isFinite(seekTimeoutMs) || seekTimeoutMs < 100) throw new Error('NativeFilm seekTimeoutMs 必须是至少 100ms 的有限数字')
  if (handler !== 'renderAt' && handler !== 'seek') throw new Error(`NativeFilm handler 不支持：${String(handler)}`)
  if (timeUnit !== 'milliseconds' && timeUnit !== 'seconds') throw new Error(`NativeFilm timeUnit 不支持：${String(timeUnit)}`)

  const {fps} = useVideoConfig()
  const {isRendering} = useRemotionEnvironment()
  const frame = useFilmFrame()
  const reactId = useId()
  const assetOriginsKey = JSON.stringify(assetOrigins)
  const stableAssetOrigins = useMemo(() => JSON.parse(assetOriginsKey) as string[], [assetOriginsKey])
  const channel = `fm-native-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const pageUrl = staticFile(nativePath)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const absolutePageUrl = useRef<string | null>(null)
  const pending = useRef(new Map<string, PendingSeek>())
  const requestNumber = useRef(0)
  const startupFinished = useRef(false)
  const readyTimer = useRef<number | null>(null)
  const [startupHandle] = useState(() => delayRender(`等待 NativeFilm 页面就绪：${nativePath}`, {
    timeoutInMilliseconds: readyTimeoutMs + seekTimeoutMs + 5000,
  }))
  const [pageDocument, setPageDocument] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  const finishStartup = useCallback(() => {
    if (startupFinished.current) return
    startupFinished.current = true
    if (readyTimer.current !== null) window.clearTimeout(readyTimer.current)
    readyTimer.current = null
    continueRender(startupHandle)
  }, [startupHandle])

  const fail = useCallback((reason: unknown) => {
    const error = asError(reason)
    finishStartup()
    for (const request of pending.current.values()) request.reject(error)
    pending.current.clear()
    cancelRender(error)
  }, [finishStartup])

  const nextRequestId = useCallback(() => `${channel}-${requestNumber.current++}`, [channel])

  const requestSeek = useCallback((requestId: string, tMs: number): SeekTicket => {
    let settled = false
    let resolvePromise!: () => void
    let rejectPromise!: (error: Error) => void
    const promise = new Promise<void>((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
    })
    const settle = (error?: Error) => {
      if (settled) return
      settled = true
      pending.current.delete(requestId)
      if (error) rejectPromise(error)
      else resolvePromise()
    }
    pending.current.set(requestId, {resolve: () => settle(), reject: (error) => settle(error)})
    const child = iframeRef.current?.contentWindow
    if (!child) settle(new Error('NativeFilm iframe 尚未加载，无法发送 seek'))
    else {
      try {
        child.postMessage({[PROTOCOL]: 1, channel, type: 'seek', requestId, tMs, latestOnly: !isRendering}, '*')
      } catch (error) {
        settle(new Error(`NativeFilm 无法向 iframe 发送 seek：${asError(error).message}`))
      }
    }
    return {promise, cancel: (error) => {
      if (!settled && child) child.postMessage({[PROTOCOL]: 1, channel, type: 'cancel-seek', requestId}, '*')
      settle(error)
    }}
  }, [channel, isRendering])

  useEffect(() => {
    let alive = true
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return
      const data = event.data as Record<string, unknown> | null
      if (!data || data[PROTOCOL] !== 1 || data.channel !== channel) return
      if (data.type === 'ready') {
        if (!startupFinished.current) {
          setReady(true)
          if (readyTimer.current !== null) window.clearTimeout(readyTimer.current)
          readyTimer.current = null
        }
      } else if (data.type === 'seek-complete' && typeof data.requestId === 'string') {
        pending.current.get(data.requestId)?.resolve()
        // Keep the startup gate through the first seek so the renderer cannot capture
        // the blank iframe between readiness and the first deterministic paint.
        if (!startupFinished.current) finishStartup()
      } else if (data.type === 'fetch-static' && typeof data.requestId === 'string'
          && typeof data.url === 'string' && (data.method === 'GET' || data.method === 'HEAD')) {
        void (async () => {
          const child = iframeRef.current?.contentWindow
          if (!child || !absolutePageUrl.current) return
          try {
            const url = nativeStaticUrl(absolutePageUrl.current, data.url as string)
            const response = await fetch(url, {method: data.method as 'GET' | 'HEAD', credentials: 'omit', cache: 'no-store', redirect: 'error'})
            const length = Number(response.headers.get('content-length') ?? 0)
            if (length > 32 * 1024 * 1024) throw new Error('静态数据超过 32 MiB 上限；请分片或缩小本地 JSON')
            const body = data.method === 'HEAD' ? null : await response.arrayBuffer()
            if (body && body.byteLength > 32 * 1024 * 1024) throw new Error('静态数据超过 32 MiB 上限；请分片或缩小本地 JSON')
            child.postMessage({[PROTOCOL]: 1, channel, type: 'fetch-static-result', requestId: data.requestId,
              status: response.status, statusText: response.statusText,
              headers: [['content-type', response.headers.get('content-type') ?? 'application/octet-stream']], body}, '*')
          } catch (error) {
            child.postMessage({[PROTOCOL]: 1, channel, type: 'fetch-static-result', requestId: data.requestId,
              status: 0, statusText: 'NativeFilm static fetch failed', headers: [], error: asError(error).message}, '*')
          }
        })()
      } else if (data.type === 'error') {
        fail(new Error(typeof data.message === 'string' ? data.message : '原生页面返回未知错误'))
      }
    }
    window.addEventListener('message', onMessage)
    readyTimer.current = window.setTimeout(() => {
      fail(new Error(`NativeFilm 页面 ${nativePath} 在 ${readyTimeoutMs}ms 内未完成 bridge readiness；需要 window.${handler}(tMs)，或显式 handler="seek" 并提供 window.seek(tMs)`))
    }, readyTimeoutMs)

    void (async () => {
      const absoluteUrl = new URL(pageUrl, window.location.href).href
      absolutePageUrl.current = absoluteUrl
      const response = await fetch(absoluteUrl, {credentials: 'same-origin'})
      if (!response.ok) throw new Error(`NativeFilm 页面加载失败：HTTP ${response.status} ${response.statusText}`)
      const html = await response.text()
      const doc = buildNativePageDocument({html, sourceUrl: absoluteUrl, channel, handler, timeUnit, readyTimeoutMs, assetOrigins: stableAssetOrigins, adapterScript})
      if (alive) setPageDocument(doc)
    })().catch((error: unknown) => {
      if (alive) fail(new Error(`NativeFilm 页面加载失败（${nativePath}）：${asError(error).message}`))
    })

    return () => {
      alive = false
      window.removeEventListener('message', onMessage)
      if (readyTimer.current !== null) window.clearTimeout(readyTimer.current)
      readyTimer.current = null
      if (!startupFinished.current) finishStartup()
      for (const request of pending.current.values()) request.reject(new Error('NativeFilm 已卸载'))
      pending.current.clear()
    }
  }, [adapterScript, channel, fail, finishStartup, handler, nativePath, pageUrl, readyTimeoutMs, stableAssetOrigins, timeUnit])

  return <AbsoluteFill style={{overflow: 'hidden', backgroundColor: 'transparent'}}>
    <iframe
      ref={iframeRef}
      title={title}
      data-fengmotion-native-film="true"
      sandbox="allow-scripts"
      srcDoc={pageDocument ?? undefined}
      aria-hidden="true"
      tabIndex={-1}
      style={{width: '100%', height: '100%', border: 0, display: 'block', pointerEvents: 'none'}}
    />
    {ready ? <NativeFilmFrameSeek
      key={frame}
      ready={ready}
      frame={frame}
      fps={fps}
      timeoutMs={seekTimeoutMs}
      requestSeek={requestSeek}
      nextRequestId={nextRequestId}
    /> : null}
  </AbsoluteFill>
}
