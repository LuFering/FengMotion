import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useState } from 'react'
import { useCrew } from '@/features/bots/components/crewContext'
import { useBotStore } from '@/features/bots/model/botStore'
import { logFilters, mergeExecutionLog, type LogFilter } from '../../model/executionLog'
import type { WorkbenchConsoleProps } from './WorkbenchConsole'
import { HintTooltip } from '@/shared/ui/tooltip'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Button } from '@/shared/ui/button'
import { HistoryLoading } from '../ConsoleChrome'
import type { useConsoleRecords } from '@/features/workbench/hooks/rightpanel/useConsoleRecords'
import { recordDuration, recordTime, type RecordItem } from '@/features/workbench/components/console/consoleRecords'
import '@/features/workbench/components/console/console.css'

export function RecordPanel({ projectId, records, projectRuns, onOpenBots, onOpenWorkflow, onRevealRound, onRetry, onOpenVersions }: Pick<WorkbenchConsoleProps,
  'projectId' | 'projectRuns' | 'onOpenBots' | 'onOpenWorkflow'> & {
  records: ReturnType<typeof useConsoleRecords>
  onRevealRound?: (roundId: string, sessionId?: string | null) => void
  /** 把用户原话放回输入框，等用户编辑或发送。 */
  onRetry?: (item: RecordItem) => void
  /** 跳到「版本」页签并定位到这一版 */
  onOpenVersions?: (version: number) => void
}) {
  const { items, loaded, error, retry, cancelRecord, stoppingIds } = records
  const crew = useCrew()
  const { bots, runs } = useBotStore()
  const [filter, setFilter] = useState<LogFilter>('全部')
  const filterRef = useSlidingIndicator({ activeKey: filter })
  const entries = mergeExecutionLog(projectId, items, crew?.items ?? [], bots, runs, projectRuns, filter)
  const includeJobs = filter === '全部' || filter === '创作与出片'
  return (
    <>
      <div ref={filterRef} className="wb-filter-row fm-slide fm-slide-track" role="group" aria-label="日志分类">
        <span className="fm-slide-thumb" aria-hidden="true" />
        {logFilters.map(value => <Button key={value} size="xs" variant="ghost" type="button"
          aria-pressed={value === filter} onClick={() => setFilter(value)}>{value}</Button>)}
      </div>
      {crew?.error && (filter === '全部' || filter === 'Bot') && <NoticeBanner tone="warn" title="Bot 任务正在重连"
        action={{ label: '重试', onClick: crew.reload }} />}
      {includeJobs && error ? <NoticeBanner className="wb-rec-error" tone="error" title="执行记录读取失败" body={error}
        action={{ label: '重试', icon: 'refresh', onClick: retry }} /> : null}
      {includeJobs && !loaded && !error && !entries.length ? (
        <HistoryLoading label="正在读取制作记录" />
      ) : entries.length === 0 ? (
        includeJobs && error ? null : <EmptyState icon="history" title="还没有执行记录" body="开始制作后，可在这里查看每次任务的结果和对应的成片版本。" />
      ) : (
        <ol className="wb-rec-list">
          {entries.map((it) => {
            if (it.kind === 'bot' || it.kind === 'workflow') {
              return <li key={it.id} className="wb-rec-item">
                <div className="wb-rec-meta">
                  <span className="wb-rec-status"><i className="fm-dot" data-s={it.status.s} />{it.status.label}</span>
                  <time dateTime={it.at}>{recordTime(it.at)}</time>
                </div>
                <Button size="xs" variant="ghost" className="wb-rec-target"
                  disabled={it.kind === 'bot' ? !onOpenBots : !onOpenWorkflow}
                  onClick={() => it.kind === 'bot' ? onOpenBots?.(it.target) : onOpenWorkflow?.({ projectId, workflowId: it.workflowId })}>
                  <span>{it.kind === 'bot' ? 'Bot' : '工作流'} · {it.title}</span><UiIcon icon={SemIcons.external} size="xs" />
                </Button>
                {it.detail && <p className="wb-rec-detail">{it.detail}</p>}
              </li>
            }
            const canReveal = Boolean(it.userMessageId && onRevealRound)
            const running = it.status.s === 'running'
            const stopping = Boolean(stoppingIds[it.id])
            const retryable = it.status.s === 'failed' || it.rawState === 'cancelled'
            const canRetry = retryable && it.kind === 'creation' && Boolean(it.prompt) && Boolean(onRetry)
            const duration = recordDuration(it.durationMs)
            const failureText = it.failure?.text ?? it.detail
            const failureTitle = it.failure?.raw && it.failure.raw !== failureText ? it.failure.raw : undefined
            return (
              <li key={it.id} className="wb-rec-item" data-tone={it.status.s}>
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
    </>
  )
}
