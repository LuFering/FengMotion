import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Button } from '@/shared/ui/button'
import { ChatSkeleton } from '@/features/chat/components'
import { useConsoleRecords } from '@/features/workbench/hooks/rightpanel/useConsoleRecords'
import { recordTime } from '@/features/workbench/components/console/consoleRecords'
import '@/features/workbench/components/console/console.css'

/**
 * 控制台「记录」页签：合并原「执行记录」与「修改审阅」。
 * 每条是一次创作任务或出片任务（后端真实列表），出了版本的挂上该版本的审阅状态；
 * 有版本的可以让监视器直接播放那一版。
 */
export function RecordPanel({ projectId, onShowVersion }: {
  projectId: string
  onShowVersion?: (version: number) => void
}) {
  const { items, loaded, error } = useConsoleRecords(projectId)
  return (
    <div className="fw-scroll wb-rec" role="tabpanel" aria-label="记录">
      {error ? <NoticeBanner className="wb-rec-error" tone="error" title="执行记录读取失败" body={error} /> : null}
      {!loaded && !error ? (
        <ChatSkeleton rows={3} />
      ) : items.length === 0 ? (
        error ? null : <div className="wb-history-empty">
          <strong>还没有执行记录</strong>
          <p>开始制作后，可以在这里查看任务进度、结果和对应的成片。</p>
        </div>
      ) : (
        <ol className="wb-rec-list">
          {items.map((it) => (
            <li key={it.id} className="wb-rec-item">
              <p className="wb-rec-title" title={it.title}>{it.title}</p>
              <div className="wb-rec-meta">
                <span className="wb-rec-status">
                  <span className="fm-dot" data-s={it.status.s} aria-hidden="true" />
                  {it.status.label}{it.version !== null ? ` v${it.version}` : ''}
                </span>
                {it.review ? <span>{it.review}</span> : null}
                <time dateTime={it.at}>{recordTime(it.at)}</time>
                {it.version !== null && onShowVersion ? (
                  <Button size="xs" variant="ghost" className="wb-rec-play" onClick={() => onShowVersion(it.version as number)}>播放此版</Button>
                ) : null}
              </div>
              {it.detail ? <p className="wb-rec-detail">{it.detail}</p> : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
