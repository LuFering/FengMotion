import { EmptyState } from '@/shared/components/fm/EmptyState'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Button } from '@/shared/ui/button'
import { ChatSkeleton } from '@/features/chat/components/ChatSkeleton'
import { useConsoleRecords } from '@/features/workbench/hooks/rightpanel/useConsoleRecords'
import { recordTime } from '@/features/workbench/components/console/consoleRecords'
import '@/features/workbench/components/console/console.css'

/**
 * 控制台「记录」页签：合并原「执行记录」与「修改审阅」。
 * 每条是一次创作任务或出片任务（后端真实列表），出了版本的挂上该版本的审阅状态；
 * 有版本的可以让监视器直接播放那一版。
 */
export function RecordPanel({ projectId, visuals, onView }: {
  projectId: string
  visuals: StageVisual[]
  onView: (visual: StageVisual) => void
}) {
  const { items, loaded, error, retry } = useConsoleRecords(projectId)
  const playable = new Map(visuals.filter((v) => v.origin === 'scene' && v.file).map((v) => [v.revision, v]))
  return (
    <div className="fw-scroll wb-rec" role="tabpanel" aria-label="记录">
      {error ? <NoticeBanner className="wb-rec-error" tone="error" title="执行记录读取失败" body={error}
        action={{ label: '重试', icon: 'refresh', onClick: retry }} /> : null}
      {!loaded && !error ? (
        <ChatSkeleton rows={3} />
      ) : items.length === 0 ? (
        error ? null : <EmptyState icon="history" title="还没有执行记录" body="开始制作后，可在这里查看任务进度和对应的成片。" />
      ) : (
        <ol className="wb-rec-list">
          {items.map((it) => {
            const visual = it.version !== null ? playable.get(it.version) : undefined
            return (
              <li key={it.id} className="wb-rec-item">
                <div className="wb-rec-meta">
                  <span className="wb-rec-status">
                    <span className="fm-dot" data-s={it.status.s} aria-hidden="true" />
                    {it.status.label}{it.version !== null ? ` v${it.version}` : ''}
                  </span>
                  <time dateTime={it.at}>{recordTime(it.at)}</time>
                </div>
                <p className="wb-rec-title" title={it.title}>{it.kind === 'render' ? '渲染成片' : it.title}</p>
                {it.detail && <p className="wb-rec-detail">{it.detail}</p>}
                {(it.review || visual) && (
                  <div className="wb-rec-actions">
                    {it.review && <span>{it.review}</span>}
                    {visual && <Button size="xs" variant="ghost" className="wb-rec-play" onClick={() => onView(visual)}>
                      <UiIcon icon={SemIcons.play} size="xs" />查看 v{it.version}
                    </Button>}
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
