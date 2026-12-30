import { useEffect, useState, type ReactNode } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { UpdateSnapshot } from '@/shared/lib/desktopBridge'
import {
  formatReleaseDate,
  formatUpdateBytes,
  formatUpdateSpeed,
  parseReleaseNotes,
  type ReleaseInline,
} from '../model/updateModel'
import '../styles/update-dialog.css'

const AUTO_RESTART_SECONDS = 3

function renderInlines(inlines: ReleaseInline[], keyPrefix: string): ReactNode[] {
  return inlines.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`
    if (token.type === 'bold') return <strong key={key}>{token.text}</strong>
    if (token.type === 'code') return <code key={key}>{token.text}</code>
    if (token.type === 'link') {
      return (
        <a key={key} href={token.href} target="_blank" rel="noopener noreferrer">
          {token.text}
        </a>
      )
    }
    return <span key={key}>{token.text}</span>
  })
}

export interface UpdateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  snapshot: UpdateSnapshot | null
  onCheckUpdates: () => void
  onDownload: (autoRestart: boolean) => void
  onCancelDownload: () => void
  onSetAutoRestart: (enabled: boolean) => void
  onQuitAndInstall: () => void
  onOpenReleasePage: () => void
}

export function UpdateDialog({
  open,
  onOpenChange,
  snapshot,
  onCheckUpdates,
  onDownload,
  onCancelDownload,
  onSetAutoRestart,
  onQuitAndInstall,
  onOpenReleasePage,
}: UpdateDialogProps) {
  const [countdownState, setCountdownState] = useState<{ key: string; left: number } | null>(null)
  const [deferredVersion, setDeferredVersion] = useState<string | null>(null)

  const phase = snapshot?.phase ?? 'idle'
  const channel = snapshot?.channel ?? 'manual-download'
  const release = snapshot?.release ?? null
  const autoRestart = snapshot?.autoRestartOnDownloaded ?? true
  const versionKey = release?.version ?? ''

  // 当 auto 通道下载完成且开启自动重启时，启动 3 秒安全倒计时（用户可随时「暂缓重启」或「立即重启」）。
  const shouldCountdown =
    phase === 'downloaded'
    && channel === 'auto'
    && autoRestart
    && deferredVersion !== versionKey

  const countdown = shouldCountdown
    ? (countdownState?.key === versionKey ? countdownState.left : AUTO_RESTART_SECONDS)
    : null

  useEffect(() => {
    if (!shouldCountdown) return
    let left = AUTO_RESTART_SECONDS
    const timer = window.setInterval(() => {
      left -= 1
      if (left <= 0) {
        window.clearInterval(timer)
        setCountdownState({ key: versionKey, left: 0 })
        onQuitAndInstall()
        return
      }
      setCountdownState({ key: versionKey, left })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [shouldCountdown, versionKey, onQuitAndInstall])

  if (!snapshot) return null

  const blocks = release?.notes ? parseReleaseNotes(release.notes) : []
  const published = formatReleaseDate(release?.publishedAt)
  const sizeText = formatUpdateBytes(release?.assetSize)
  const transferred = formatUpdateBytes(snapshot.progress?.transferred)
  const total = formatUpdateBytes(snapshot.progress?.total || release?.assetSize)
  const speed = formatUpdateSpeed(snapshot.progress?.bytesPerSecond)
  const percent = snapshot.progress ? Math.max(0, Math.min(100, Math.round(snapshot.progress.percent))) : 0

  const titleText =
    phase === 'downloading'
      ? `正在下载 v${release?.version ?? ''}`
      : phase === 'downloaded'
        ? channel === 'auto'
          ? `v${release?.version ?? ''} 已就绪`
          : `v${release?.version ?? ''} 安装包已下载`
        : phase === 'installing'
          ? '正在重启并安装更新'
          : phase === 'error'
            ? '更新未完成'
            : phase === 'up-to-date'
              ? '当前已是最新版本'
              : phase === 'checking'
                ? '正在检查更新…'
                : `发现新版本 v${release?.version ?? ''}`

  const badgeTone = phase === 'error' ? 'error' : phase === 'downloaded' || phase === 'up-to-date' ? 'ok' : undefined
  const badgeLabel =
    phase === 'error'
      ? '需要重试'
      : phase === 'downloaded'
        ? '已就绪'
        : phase === 'downloading'
          ? `${percent}%`
          : phase === 'up-to-date'
            ? `v${snapshot.currentVersion}`
            : release
              ? `v${snapshot.currentVersion} → v${release.version}`
              : `v${snapshot.currentVersion}`

  const deferRestart = () => {
    setDeferredVersion(versionKey)
    setCountdownState(null)
    onSetAutoRestart(false)
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 backdrop-blur-[2px] fm-update-overlay" />
        <DialogPrimitive.Content
          data-fm-update-dialog=""
          className="fixed top-1/2 left-1/2 grid max-h-[calc(100dvh-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto outline-none fm-update-dialog"
        >
          <div className="fm-upd-head">
            <div className="fm-upd-title-row">
              <DialogPrimitive.Title className="fm-upd-title">{titleText}</DialogPrimitive.Title>
              <span className="fm-upd-badge" data-tone={badgeTone}>{badgeLabel}</span>
            </div>
            <DialogPrimitive.Description className="fm-upd-meta">
              {published && <span>发布于 {published}</span>}
              {release?.assetName && <span>{release.assetName}</span>}
              {release?.assetSize ? <span>{sizeText}</span> : null}
              {!release && <span>当前桌面版 v{snapshot.currentVersion}</span>}
            </DialogPrimitive.Description>
          </div>

          <DialogPrimitive.Close asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-3.5 right-3.5"
              aria-label="关闭更新弹窗"
            >
              <UiIcon icon={SemIcons.close} />
            </Button>
          </DialogPrimitive.Close>

          {snapshot.channelReason && (phase === 'available' || phase === 'downloaded') && (
            <p className="fm-upd-channel-note">{snapshot.channelReason}</p>
          )}

          {phase === 'downloading' && (
            <div className="fm-upd-progress" role="status" aria-live="polite">
              <div className="fm-upd-progress-bar" aria-label={`下载进度 ${percent}%`}>
                <div className="fm-upd-progress-fill" style={{ width: `${percent}%` }} />
              </div>
              <div className="fm-upd-progress-meta">
                <span>{transferred} / {total}</span>
                <span>{[speed, `${percent}%`].filter(Boolean).join(' · ')}</span>
              </div>
            </div>
          )}

          {phase === 'downloaded' && (
            <div className="fm-upd-ready-box" role="status" aria-live="polite">
              {channel === 'auto' ? (
                countdown !== null ? (
                  <>
                    <strong>下载完成，{countdown} 秒后自动重启并安装更新…</strong>
                    <small>重启前会自动安全停止后台渲染服务；也可点击「暂缓重启」继续当前创作。</small>
                  </>
                ) : (
                  <>
                    <strong>新版本已下载就绪。</strong>
                    <small>可立即重启安装，或在下次退出 FengMotion 时自动完成更新。</small>
                  </>
                )
              ) : (
                <>
                  <strong>新版安装包已下载完成。</strong>
                  {snapshot.downloadedFilePath && <small>{snapshot.downloadedFilePath}</small>}
                </>
              )}
            </div>
          )}

          {phase === 'installing' && (
            <div className="fm-upd-ready-box" role="status" aria-live="polite">
              <strong>正在安全停止后台服务并启动安装…</strong>
              <small>安装完成后应用会自动重新启动，请稍候。</small>
            </div>
          )}

          {phase === 'error' && (
            <div className="fm-upd-error-box" role="alert">
              <div>{snapshot.error || '检查或下载更新失败。'}</div>
              <small style={{ display: 'block', marginTop: 6, color: 'var(--dim)' }}>
                若所在网络访问 GitHub 不稳定，可在「设置 → 能力服务与渲染 → 网络代理」中配置代理后重试。
              </small>
            </div>
          )}

          {release && (phase === 'available' || phase === 'downloading' || phase === 'downloaded' || phase === 'error') && (
            <div className="fm-upd-notes-wrap">
              <div className="fm-upd-notes-label">
                <span>更新内容</span>
                <button type="button" className="fm-upd-notes-link" onClick={onOpenReleasePage}>
                  在 GitHub 查看
                  <UiIcon icon={SemIcons.external} size="sm" />
                </button>
              </div>
              <div className="fm-upd-notes">
                {blocks.length > 0 ? blocks.map((block, i) => {
                  if (block.type === 'heading') {
                    return block.level === 2
                      ? <h3 key={`b-${i}`}>{renderInlines(block.inlines, `h-${i}`)}</h3>
                      : <h4 key={`b-${i}`}>{renderInlines(block.inlines, `h-${i}`)}</h4>
                  }
                  if (block.type === 'list') {
                    return (
                      <ul key={`b-${i}`}>
                        {block.items.map((item, j) => (
                          <li key={`li-${i}-${j}`}>{renderInlines(item, `li-${i}-${j}`)}</li>
                        ))}
                      </ul>
                    )
                  }
                  return <p key={`b-${i}`}>{renderInlines(block.inlines, `p-${i}`)}</p>
                }) : (
                  <p>该发行版未填写更新说明，可前往 GitHub Releases 页面查看详情。</p>
                )}
              </div>
            </div>
          )}

          <div className="fm-upd-foot">
            {channel === 'auto' && (phase === 'available' || phase === 'downloading') ? (
              <label className="fm-upd-opt">
                <Checkbox
                  checked={autoRestart}
                  onCheckedChange={(v) => onSetAutoRestart(v === true)}
                />
                <span>下载完成后自动重启安装</span>
              </label>
            ) : <span />}

            <div className="fm-upd-actions">
              {phase === 'available' && (
                <>
                  <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>稍后提醒</Button>
                  {channel === 'auto' && (
                    <Button size="sm" onClick={() => { setDeferredVersion(null); onDownload(autoRestart) }}>
                      <UiIcon icon={SemIcons.download} size="sm" />
                      立即更新并重启
                    </Button>
                  )}
                  {channel === 'manual-download' && (
                    <Button size="sm" onClick={() => onDownload(false)}>
                      <UiIcon icon={SemIcons.download} size="sm" />
                      下载安装包
                    </Button>
                  )}
                  {channel === 'external-only' && (
                    <Button size="sm" onClick={onOpenReleasePage}>
                      <UiIcon icon={SemIcons.external} size="sm" />
                      前往 GitHub 下载
                    </Button>
                  )}
                </>
              )}

              {phase === 'downloading' && (
                <>
                  <Button variant="outline" size="sm" onClick={onCancelDownload}>取消下载</Button>
                  <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>后台下载</Button>
                </>
              )}

              {phase === 'downloaded' && channel === 'auto' && (
                <>
                  <Button variant="outline" size="sm" onClick={deferRestart}>
                    {countdown !== null ? '暂缓重启' : '下次退出时安装'}
                  </Button>
                  <Button size="sm" onClick={() => { setDeferredVersion(versionKey); setCountdownState(null); onQuitAndInstall() }}>
                    立即重启安装
                  </Button>
                </>
              )}

              {phase === 'downloaded' && channel !== 'auto' && (
                <>
                  <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>稍后安装</Button>
                  <Button size="sm" onClick={onQuitAndInstall}>
                    打开安装包
                  </Button>
                </>
              )}

              {phase === 'installing' && (
                <Button size="sm" disabled>正在重启…</Button>
              )}

              {phase === 'error' && (
                <>
                  <Button variant="outline" size="sm" onClick={onOpenReleasePage}>前往 GitHub 下载</Button>
                  <Button size="sm" onClick={() => (release ? onDownload(autoRestart) : onCheckUpdates())}>
                    <UiIcon icon={SemIcons.refresh} size="sm" />
                    重试
                  </Button>
                </>
              )}

              {(phase === 'up-to-date' || phase === 'idle' || phase === 'checking') && (
                <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>关闭</Button>
              )}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
