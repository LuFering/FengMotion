import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useState } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/shared/ui/sheet'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { ChatSkeleton } from '@/features/chat/components/ChatSkeleton'
import type { WorkbenchReview } from '@/features/workbench/hooks/useWorkbenchReview'
import { useProjectBrief } from '@/features/workbench/hooks/rightpanel/useConsoleRecords'
import { recordTime } from '@/features/workbench/components/console/consoleRecords'
import '@/features/workbench/components/console/console.css'

/** 旧「创作要求」分区枚举；工作台仍有一份 briefSection 状态，类型保留在这里。 */
export type BriefSection = 'all' | 'original' | 'keep' | 'corrections'

/**
 * 创作要求抽屉：从项目菜单打开，覆盖在左栏上，不再整块替换画面区。
 * 原始需求读项目里的 prompt.original.md，后续纠正读 corrections.md（都是真实文件）；
 * 保留要求是本机记录、随每轮提交。
 */
export function BriefDrawer({ projectId, open, onClose, review }: {
  projectId: string
  open: boolean
  onClose: () => void
  review: WorkbenchReview
}) {
  const brief = useProjectBrief(projectId, open)
  const original = brief.original?.trim() ?? ''
  /* corrections.md 第一条通常就是原始需求本身，不重复列 */
  const corrections = brief.corrections.filter((c) => c.text !== original)
  return (
    <Sheet open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <SheetContent side="left" className="wb-brief-sheet">
        <SheetHeader className="wb-brief-head">
          <SheetTitle>创作要求</SheetTitle>
          <SheetDescription className="sr-only">项目的原始需求、后续纠正与保留要求</SheetDescription>
        </SheetHeader>
        <div className="wb-brief-body">
          {brief.error ? <NoticeBanner className="wb-rec-error" tone="error" title="创作要求读取失败" body={brief.error} /> : null}
          {!brief.loaded && !brief.error ? <ChatSkeleton rows={2} /> : (
            <>
              <section className="wb-brief-sec">
                <h3>原始需求</h3>
                {original ? <p className="wb-brief-text">{original}</p> : <p className="wb-rec-empty">项目里还没有原始需求</p>}
              </section>
              <section className="wb-brief-sec">
                <h3>后续纠正<span className="wb-brief-count">{corrections.length}</span></h3>
                {corrections.length > 0 ? (
                  <ol>
                    {corrections.map((c, i) => (
                      <li key={c.requestId ?? i}>
                        <p className="wb-brief-text">{c.text}</p>
                        <time dateTime={c.at}>{recordTime(c.at)}</time>
                      </li>
                    ))}
                  </ol>
                ) : <p className="wb-rec-empty">没有纠正</p>}
              </section>
            </>
          )}
          {open ? <KeepNotes review={review} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function KeepNotes({ review }: { review: WorkbenchReview }) {
  const [draft, setDraft] = useState(review.keepNotes)
  return (
    <section className="wb-brief-sec">
      <h3>保留要求<span className="wb-brief-count">随每轮提交</span></h3>
      <Textarea rows={3} value={draft} aria-label="保留要求" placeholder="每轮修改都要保持不变的内容"
        onChange={(e) => setDraft(e.target.value)} />
      <div className="wb-brief-actions">
        <Button size="sm" disabled={draft.trim() === review.keepNotes} onClick={() => review.setKeepNotes(draft)}>保存</Button>
      </div>
    </section>
  )
}
