import { useEffect, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { getFileURL } from '@/features/assets/services/assetApiService'
import { MEDIA_LABEL, type MediaType } from '@/features/assets/model/myAssets'
import type { AgentReference } from '@/api/studioApi'
import type { MonitorVisualKind } from '@/features/workbench/model/monitorVisual'
import { Button } from '@/shared/ui/button'

/** 监看区的问题：工作流返工（未关联场景）或场景缺素材（带真实场景与时间）。 */
export interface MonitorProblem {
  id: string
  title: string
  meta: string
  /** 场景名 + 时间，或「未关联场景」。 */
  location: string
  locatable: boolean
  /** 可定位时的问题目标（内容单元引用）；未关联场景的问题没有。 */
  sceneRef?: AgentReference
}

/** 监看区的大画面候选项：当前预览 / 参考素材 / 方向样稿 / 试片 —— 类型按数据来源标，不混叫。 */
export interface MonitorVisualItem {
  id: string
  name: string
  kind: MonitorVisualKind
  mediaType: MediaType
  thumb?: string
  filePath?: string
  assetId?: string
  license?: string
  sourceLabel?: string
}

/** 问题：收起时只露标题；点标题才展开详情与动作，不默认铺开。 */
export function MonitorProblemsCollapsed({ problems, expandedId, onToggle, onLocate, onAskFix }:
  { problems: MonitorProblem[]; expandedId: string | null
    onToggle: (id: string) => void; onLocate: (p: MonitorProblem) => void; onAskFix: (p: MonitorProblem) => void }) {
  if (problems.length === 0) return null
  const expanded = problems.find((p) => p.id === expandedId) ?? null
  return (
    <div className="fw-mon-problems">
      <div className="fw-mon-problem-row">
        <span className="fw-mon-problem-label">问题</span>
        {problems.map((p) => (
          <Button type="button" variant="ghost" size="xs" className="fw-mon-problem-btn" key={p.id}
                  aria-expanded={expandedId === p.id}
                  onClick={() => onToggle(p.id)}>
            <span className="fm-dot" data-s="failed" />
            {p.title}
          </Button>
        ))}
      </div>
      {expanded && (
        <div className="fw-mon-problem-detail">
          <span className="fw-mon-problem-meta">{expanded.meta} · {expanded.location}</span>
          <span className="spacer" />
          {expanded.locatable && <Button type="button" variant="ghost" size="xs" className="fw-mon-btn" onClick={() => onLocate(expanded)}>定位 ›</Button>}
          <Button type="button" variant="ghost" size="xs" className="fw-mon-btn strong" onClick={() => onAskFix(expanded)}>让 AI 修改 ›</Button>
        </div>
      )}
    </div>
  )
}

/** 大画面预览：只放画面本身。名字、类型、返回、向 AI 说这个都在上方工具条里，不再重复一栏。 */
export function MonitorMediaPreview({ item }:
  { item: MonitorVisualItem }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let on = true
    const p = item.assetId
      ? getFileURL(item.assetId)
      : Promise.resolve(item.filePath ?? item.thumb ?? null)
    void p.then((u) => { if (on) setUrl(u ?? item.thumb ?? null) }).catch(() => { if (on) setFailed(true) })
    return () => { on = false }
  }, [item, retry])
  return (
    <div className="fw-mon-preview">
      {failed || (url === null && item.mediaType !== 'image' && !item.filePath && !item.assetId) ? (
        <div className="wb-reference-error"><UiIcon icon={SemIcons.file} size="xl" /><span>素材暂时无法预览</span><Button type="button" variant="secondary" size="xs" onClick={() => { setFailed(false); setRetry((value) => value + 1) }}>重新加载</Button></div>
      ) : url === null ? (
        <div className="fw-mon-empty-sub">正在取文件…</div>
      ) : item.mediaType === 'video' ? (
        <video key={retry} className="fw-mon-preview-media" src={url} controls playsInline onError={() => setFailed(true)} />
      ) : item.mediaType === 'image' ? (
        <img key={retry} className="fw-mon-preview-media" src={url} alt={item.name} onError={() => setFailed(true)} />
      ) : (
        <div className="fw-mon-empty-sub">
          {MEDIA_LABEL[item.mediaType] ?? item.mediaType}文件不支持在这里预览：{item.name}
        </div>
      )}
    </div>
  )
}
