import type { ChatMessage } from '@/features/chat/hooks/useChat'
import { HintTooltip } from '@/shared/ui/tooltip'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Button } from '@/shared/ui/button'
import { HistoryHeader, HistoryLoading } from '../ConsoleChrome'
import { useConsoleRecords } from '@/features/workbench/hooks/rightpanel/useConsoleRecords'
import { recordDuration, recordTime, type RecordItem } from '@/features/workbench/components/console/consoleRecords'
import '@/features/workbench/components/console/console.css'

/**
 * 控制台「记录」页签：每次创作任务或出片任务一行（后端真实列表），只陈述任务事实 ——
 * 状态、耗时、产出的版本、失败原因。失败且留有用户原话的任务可把原话放回输入框重新编辑；
 * 出了版本的从这里跳到「版本」页签，播放、下载、恢复都在那里。
 */
export function RecordPanel({ projectId, renderBusy = false, messages, activeSessionId = null, onRevealRound, onRetry, onOpenVersions, onNotice }: {
  projectId: string
  renderBusy?: boolean
  messages: readonly ChatMessage[]
  activeSessionId?: string | null
  onRevealRound?: (roundId: string, sessionId?: string | null) => void
  /** 把用户原话放回输入框，等用户编辑或发送。 */
  onRetry?: (item: RecordItem) => void
  /** 跳到「版本」页签并定位到这一版 */
  onOpenVersions?: (version: number) => void
  onNotice?: (message: string) => void
}) {
  const { items, loaded, error, retry, cancelRecord, stoppingIds } = useConsoleRecords(projectId, messages, activeSessionId, onNotice, renderBusy)
  return (
    <div className="fw-scroll wb-side-page wb-rec" role="tabpanel" aria-label="记录" tabIndex={0}>
      <HistoryHeader title="制作记录">
        {items.length > 0 && <span>共 {items.length} 条</span>}
      </HistoryHeader>
      {error ? <NoticeBanner className="wb-rec-error" tone="error" title="执行记录读取失败" body={error}
        action={{ label: '重试', icon: 'refresh', onClick: retry }} /> : null}
      {!loaded && !error ? (
        <HistoryLoading label="正在读取制作记录" />
      ) : items.length === 0 ? (
        error ? null : <EmptyState icon="history" title="还没有执行记录" body="开始制作后，可在这里查看每次任务的结果和对应的成片版本。" />
      ) : (
        <ol className="wb-rec-list">
          {items.map((it) => {
            const canReveal = Boolean(it.userMessageId && onRevealRound)
            const running = it.status.s === 'running'
            const stopping = Boolean(stoppingIds[it.id])
            const retryable = it.status.s === 'failed' || it.rawState === 'cancelled'
            const canRetry = retryable && it.kind === 'creation' && Boolean(it.prompt) && Boolean(onRetry)
            const duration = recordDuration(it.durationMs)
            const failureText = it.failure?.text ?? it.detail
            const failureTitle = it.failure?.raw && it.failure.raw !== failureText ? it.failure.raw : undefined
            return (
              <li key={it.id} className="wb-rec-item">
                <div className="wb-rec-meta">
                  <span className="wb-rec-status">
                    <span className="fm-dot" data-s={it.status.s} aria-hidden="true" />
                    {it.status.label}
                  </span>
                  {it.version !== null && !onOpenVersions && <span>v{it.version}</span>}
                  <time dateTime={it.at}>{recordTime(it.at)}</time>
                  {duration && <span>耗时 {duration}</span>}
                </div>
                <HintTooltip enabled={it.title.length > 22} label={it.title} side="left">
                  <p className="wb-rec-title">{it.kind === 'render' ? '渲染成片' : it.title}</p>
                </HintTooltip>
                {failureText && <p className="wb-rec-detail" title={failureTitle}>{failureText}</p>}
                {(running || canReveal || canRetry || (it.version !== null && onOpenVersions)) && (
                  <div className="wb-rec-actions">
                    {running && (
                      <Button size="xs" variant="ghost" className="wb-rec-stop" disabled={stopping} onClick={() => void cancelRecord(it)}>
                        <UiIcon icon={SemIcons.stop} size="xs" />{stopping ? '停止中…' : '停止'}
                      </Button>
                    )}
                    {canReveal && (
                      <Button size="xs" variant="ghost" className="wb-rec-jump" onClick={() => onRevealRound!(it.userMessageId!, it.sessionId)}>
                        <UiIcon icon={SemIcons.chat} size="xs" />回原对话
                      </Button>
                    )}
                    {canRetry && (
                      <Button size="xs" variant="ghost" className="wb-rec-retry" onClick={() => onRetry!(it)}>
                        <UiIcon icon={SemIcons.edit} size="xs" />重新编辑
                      </Button>
                    )}
                    {it.version !== null && onOpenVersions && (
                      <Button size="xs" variant="ghost" className="wb-rec-open-versions" onClick={() => onOpenVersions(it.version!)}>
                        查看版本 v{it.version}<UiIcon icon={SemIcons.chevronRight} size="xs" />
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
