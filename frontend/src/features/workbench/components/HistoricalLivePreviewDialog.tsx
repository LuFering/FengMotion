import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { createHistoricalPreviewLeases, startKeepAlive } from '@/features/workbench/hooks/stage/useLivePreview'

interface HistoricalLivePreviewDialogProps {
  projectId: string
  version: number | null
  onClose: () => void
}

const previewLeases = createHistoricalPreviewLeases({
  startHistoricalLivePreview: (projectId, version) => studioHttpApi().task.startHistoricalLivePreview(projectId, version),
  stopHistoricalLivePreview: (projectId, version) => studioHttpApi().task.stopHistoricalLivePreview(projectId, version),
})

/** 历史源码快照的独立只读画面，不接入当前工作稿、时间线或修改目标。 */
export function HistoricalLivePreviewDialog({ projectId, version, onClose }: HistoricalLivePreviewDialogProps) {
  const [result, setResult] = useState<{ key: string; url: string | null; error: string | null }>({ key: '', url: null, error: null })
  const [attempt, setAttempt] = useState(0)
  const key = version === null ? '' : `${projectId}:${version}`

  useEffect(() => {
    if (version === null) return
    let active = true
    const currentKey = `${projectId}:${version}`
    const rawLease = previewLeases.acquire(projectId, version)
    const lease = {
      ...rawLease,
      renew: () => rawLease.renew().then((nextUrl) => {
        if (active && nextUrl) {
          setResult((prev) => (prev.key === currentKey && prev.url === nextUrl ? prev : { key: currentKey, url: nextUrl, error: null }))
        }
        return nextUrl
      }),
    }
    let stopKeepAlive: (() => void) | null = null
    void lease.start.then((url) => {
      if (!active) return
      setResult({ key: currentKey, url, error: url ? null : '预览服务没有返回画面地址。' })
      /* 拿到地址后通过同一租约开始保活：续期返回不同端口/地址时同步更新 iframe，关闭时等待在途续期落定再释放 */
      if (url) stopKeepAlive = startKeepAlive(() => lease.renew())
    }).catch((error: unknown) => {
      const message = error instanceof Error && error.message ? error.message : '历史源码预览启动失败。'
      if (active) setResult({ key: currentKey, url: null, error: message })
    })
    return () => {
      active = false
      stopKeepAlive?.()
      lease.release()
    }
  }, [projectId, version, attempt])

  const current = result.key === key ? result : null
  const requestKey = key ? `${key}:${attempt}` : ''
  return (
    <Dialog open={version !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent key={requestKey} className="w-[min(1040px,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] sm:max-w-[min(1040px,calc(100vw-2rem))] gap-3 p-4" showCloseButton>
        <DialogHeader className="pr-8">
          <DialogTitle>历史版本 v{version ?? ''} · 源码只读预览</DialogTitle>
          <DialogDescription>运行该版本保存的源码快照。此画面不会修改当前工作稿。</DialogDescription>
        </DialogHeader>
        <div className="relative flex min-h-[240px] max-h-[min(70vh,760px)] aspect-video items-center justify-center overflow-hidden rounded-lg border border-border bg-black" aria-live="polite">
          {current?.url ? (
            <iframe src={current.url} className="h-full w-full border-0" title={`历史版本 v${version} 源码只读预览`} sandbox="allow-scripts allow-same-origin" allow="autoplay; fullscreen" />
          ) : current?.error ? (
            <div className="flex max-w-md flex-col items-center gap-3 p-6 text-center text-sm text-white" role="alert">
              <span>{current.error}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => {
                if (version === null) return
                setResult({ key: '', url: null, error: null })
                setAttempt(value => value + 1)
              }}>
                <UiIcon icon={SemIcons.refresh} size="xs" />重试
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm text-white/80" role="status">
              <UiIcon icon={SemIcons.loading} size="sm" className="animate-spin" />正在准备历史源码…
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
