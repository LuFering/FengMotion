import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { ProjectPresetRecord } from '@/api/skillPresets'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { ChatSkeleton } from '@/features/chat/components/ChatSkeleton'
import type { WorkbenchReview } from '@/features/workbench/hooks/useWorkbenchReview'
import { useProjectBrief } from '@/features/workbench/hooks/rightpanel/useConsoleRecords'
import { recordTime } from '@/features/workbench/components/console/consoleRecords'
import { toast } from '@/shared/lib/toast'
import '@/features/workbench/components/console/console.css'

/** 旧「创作要求」分区枚举；工作台仍有一份 briefSection 状态，类型保留在这里。 */
export type BriefSection = 'all' | 'original' | 'keep' | 'corrections'

/**
 * 项目要求悬浮弹窗：从项目菜单打开，居中浮层展示项目的原始需求、修改记录与本机保留项。
 * 原始需求只读（项目文件 prompt.original.md），修改记录读 corrections.md；
 * 本机保留项保存在浏览器本地、随后续修改提交。
 */
export function BriefDrawer({ projectId, open, onClose, review }: {
  projectId: string
  open: boolean
  onClose: () => void
  review: WorkbenchReview
}) {
  const brief = useProjectBrief(projectId, open)
  const [presetState, setPresetState] = useState<{ key: string; record: ProjectPresetRecord | null; failed: boolean } | null>(null)
  useEffect(() => {
    if (!open) return
    let active = true
    void studioHttpApi().skillPresets.getProjectPreset(projectId)
      .then(record => { if (active) setPresetState({ key: projectId, record, failed: false }) })
      .catch(() => { if (active) setPresetState({ key: projectId, record: null, failed: true }) })
    return () => { active = false }
  }, [open, projectId])
  const preset = presetState?.key === projectId && !presetState.failed ? presetState.record : null
  const original = brief.original?.trim() ?? ''
  const decisions = brief.decisions?.trim() ?? ''
  /* corrections.md 第一条通常就是原始需求本身，不重复列 */
  const corrections = brief.corrections.filter((c) => c.text !== original)
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="wb-brief-dialog">
        <DialogHeader className="wb-brief-head">
          <DialogTitle className="wb-brief-title">项目要求</DialogTitle>
          <DialogDescription className="wb-brief-subtitle">原始需求和修改记录随项目保存，仅供查阅。</DialogDescription>
        </DialogHeader>
        <div className="wb-brief-body">
          {brief.originalIntegrity === 'suspect' ? (
            <NoticeBanner
              tone="warn"
              title="原始需求（prompt.original.md）完整性存疑"
              body={brief.originalIntegrityReasons.length
                ? brief.originalIntegrityReasons.join('；')
                : '检测到原文存在重复段落或混入了工作稿模板标题。系统只做报告，不会自动改写原文。'}
            />
          ) : null}
          {brief.error ? <NoticeBanner className="wb-rec-error" tone="error" title="项目要求读取失败" body={brief.error} /> : null}
          {!brief.loaded && !brief.error ? <ChatSkeleton rows={2} /> : (
            <>
              <section className="wb-brief-sec">
                <div className="wb-brief-sec-head">
                  <h3>原始需求</h3>
                  <span>只读 · 项目文件</span>
                </div>
                {original ? <p className="wb-brief-text">{original}</p>
                  : <p className="wb-brief-empty">首次制作后，原始需求会保存在这里。</p>}
              </section>
              {decisions && (
                <section className="wb-brief-sec">
                  <div className="wb-brief-sec-head">
                    <h3>已采用决定</h3>
                  </div>
                  <p className="wb-brief-text">{decisions}</p>
                </section>
              )}
              <section className="wb-brief-sec">
                <div className="wb-brief-sec-head">
                  <h3>修改记录</h3>
                  <span>{corrections.length ? `${corrections.length} 条` : '暂无后续修改'}</span>
                </div>
                {corrections.length > 0 && (
                  <ol className="wb-brief-log">
                    {corrections.map((c, i) => (
                      <li key={c.requestId ?? i}>
                        <time dateTime={c.at}>{recordTime(c.at)}</time>
                        <p className="wb-brief-text">{c.text}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              <section className="wb-brief-sec">
                <div className="wb-brief-sec-head">
                  <h3>视频类型预设</h3>
                  <span>{presetState?.key !== projectId ? '正在读取…' : presetState.failed ? '暂时无法读取'
                    : preset ? '只读 · 当前项目' : '未使用预设'}</span>
                </div>
                {preset && <p className="wb-brief-text">{preset.name}<small>{preset.sourceRepo} · {preset.skillPath}</small></p>}
              </section>
            </>
          )}
          {open ? <KeepNotes key={projectId} review={review} /> : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function KeepNotes({ review, inline = false }: { review: WorkbenchReview; inline?: boolean }) {
  const label = inline ? '始终保留' : '本机保留项'
  const [draft, setDraft] = useState(review.keepNotes)
  const trimmed = draft.trim()
  const unchanged = trimmed === review.keepNotes
  return (
    <section className="wb-brief-sec wb-brief-sec-keep">
      <div className="wb-brief-sec-head">
        <h3><UiIcon icon={SemIcons.pin} size="sm" />{label}</h3>
        <span>仅存本机，随每轮修改提交</span>
      </div>
      <Textarea
        rows={3}
        className="wb-brief-textarea"
        value={draft}
        aria-label={label}
        placeholder="写下每次修改都要保留的内容，例如暖色调和片尾字幕的样式。"
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="wb-brief-actions">
        <span className="wb-brief-status" role="status">
          {!unchanged ? '有未保存修改' : trimmed ? '已保存' : ''}
        </span>
        <div className="wb-brief-action-btns">
          {trimmed || review.keepNotes ? (
            <Button size="sm" variant="ghost" onClick={() => {
              setDraft('')
              review.setKeepNotes('')
              toast('已清空本机保留项。')
            }}>清空</Button>
          ) : null}
          <Button size="sm" disabled={unchanged} onClick={() => {
            review.setKeepNotes(draft)
            toast('本机保留项已保存，将随后续修改提交。')
          }}>保存</Button>
        </div>
      </div>
    </section>
  )
}
