import { ErrorState } from '@/shared/components/fm/ErrorState'
import { useEffect, useRef, useState } from 'react'
import type { HtmlElementInfo, SceneDocument } from '@/features/scene-editor/model/types'
import { resolveDocument } from '@/features/scene-editor/services/sceneEditorService'

/**
 * 校验源场景文件路径是否为安全的相对路径：
 * 拒绝空串、首尾空白、控制字符、前导 `/`、反斜杠 `\`、路径穿越 `..` 及任意 URL scheme（如 `http:`/`https:`/`javascript:`/`data:`）。
 */
export function isSafeRelativeSceneFile(file: string | undefined | null): boolean {
  if (typeof file !== 'string') return false
  const trimmed = file.trim()
  if (!trimmed || trimmed !== file) return false
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return false
  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('..')) return false
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) return false
  let decoded: string
  try {
    decoded = decodeURIComponent(trimmed)
  } catch {
    return false
  }
  if (decoded.startsWith('/') || decoded.includes('\\') || decoded.includes('..')) return false
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(decoded)) return false
  return true
}

export function HtmlScenePreview({
  document,
  time,
  selected,
  onSelect,
  onElements,
}: {
  document: SceneDocument
  time: number
  selected: string | null
  onSelect: (id: string) => void
  onElements: (items: HtmlElementInfo[]) => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const host = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [resolved, setResolved] = useState(document)
  const sourceFile = document.source?.file
  const safeSource = isSafeRelativeSceneFile(sourceFile)
  useEffect(() => {
    let active = true
    void resolveDocument(document)
      .then((doc) => active && setResolved(doc))
      .catch((err) => setError(String(err)))
    return () => {
      active = false
    }
  }, [document])
  useEffect(() => {
    const el = host.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== frame.current?.contentWindow ||
        event.data?.channel !== 'feng-editor'
      ) return
      if (event.data.type === 'ready') {
        onElements(event.data.elements)
        setReady(true)
      } else if (event.data.type === 'select') onSelect(event.data.id)
      else if (event.data.type === 'error') setError(event.data.message)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [onSelect, onElements])
  useEffect(() => {
    if (!ready) return
    frame.current?.contentWindow?.postMessage(
      {
        channel: 'feng-editor',
        type: 'update',
        time,
        duration: document.durationSeconds,
        patches: resolved.patches,
        selected,
      },
      window.location.origin,
    )
  }, [document, time, selected, ready, resolved])
  const scale = Math.min(size.width / document.width, size.height / document.height) || 0
  const displayError = error || (!safeSource ? '源场景路径无效，已阻止加载。' : '')
  return (
    <div className="se-html-host" ref={host}>
      {displayError ? (
        <div className="se-message">
          <ErrorState title="场景预览加载失败" body={displayError} />
        </div>
      ) : (
        <>
          <iframe
            ref={frame}
            title={`源场景：${document.name}`}
            src={`./${sourceFile}`}
            sandbox="allow-scripts allow-same-origin"
            style={{
              width: document.width,
              height: document.height,
              transform: `scale(${scale})`,
              left: (size.width - document.width * scale) / 2,
              top: (size.height - document.height * scale) / 2,
            }}
            onLoad={() => {
              try {
                const doc = frame.current?.contentDocument
                if (!doc) throw Error()
                const script = doc.createElement('script')
                script.src = new URL('./editor-engine/html-bridge.js', window.location.href).href
                script.onerror = () => setError('编辑桥接加载失败，请重新打开场景。')
                doc.body.append(script)
              } catch {
                setError('无法连接源场景。')
              }
            }}
          />
          {!ready && <div className="se-loading" role="status">正在加载真实源工程…</div>}
        </>
      )}
    </div>
  )
}
