import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useState } from 'react'
import { HintTooltip } from '@/shared/ui/tooltip'
import { AnnotationBar } from './AnnotationBar'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { formatMediaTime } from '@/features/workbench/model/previewGeometry'
import type { ElementInspector, InspectorTarget } from '@/features/workbench/hooks/stage/useElementInspector'
import type { NormRect } from '@/features/workbench/model/elementEdit'
import '@/features/workbench/styles/workbench/element-edit.css'

export function ElementInspectorPopover({ inspector, fps }: { inspector: ElementInspector; fps: number }) {
  const { target, anchor } = inspector
  if (!target || !anchor) return null
  const key = JSON.stringify([inspector.annotation.key, target.kind, target.frame,
    target.kind === 'element' ? target.element.id : inspector.targetBox(target)])
  return <Popover key={key} inspector={inspector} target={target} anchor={anchor} fps={fps} />
}

function Popover({ inspector, target, anchor, fps }: {
  inspector: ElementInspector; target: InspectorTarget; anchor: NonNullable<ElementInspector['anchor']>; fps: number
}) {
  const [expanded, setExpanded] = useState(false)
  const original = target.kind === 'element' ? target.element.properties.text : ''
  const [text, setText] = useState(original)
  const timeOf = (frame: number) => formatMediaTime(frame / fps)
  const pct = (n: number) => `${Math.round(n * 100)}%`
  const box: NormRect | null = target.kind === 'element' ? target.element.placement?.bounds ?? null
    : target.kind === 'region' ? target.rect : null

  const title = target.kind === 'element' ? target.element.label : target.kind === 'region' ? '框选区域' : '画面这一处'
  const icon = target.kind === 'element' ? SemIcons.text : target.kind === 'region' ? SemIcons.scan : SemIcons.target
  const changed = target.kind === 'element' && text !== original
  const canEdit = target.kind === 'element' && !inspector.editBlocked
  const label = target.kind === 'element' ? '编辑文字和查看属性' : '查看位置和版本'
  return (
    <AnnotationBar actions={inspector.annotation} target={{ label: title, rect: inspector.targetBox(target) }}
      time={timeOf(target.frame)} disabled={inspector.saving || inspector.busy} close={inspector.close}
      expanded={expanded} collapse={() => setExpanded(false)} stage={anchor.stage}
      anchor={{ left: anchor.leftX ?? anchor.x, right: anchor.x, top: anchor.top ?? anchor.y, bottom: anchor.bottom ?? anchor.y }}
      tools={<>
        <span className="wb-annotation-label"><UiIcon icon={icon} size="xs" />{title}</span>
        <i className="lve-sep" aria-hidden="true" />
        <HintTooltip label={label} side="top">
          <Button type="button" variant="ghost" size="xs" className="lve-btn" aria-label={label} aria-expanded={expanded}
            aria-pressed={expanded} onClick={() => setExpanded(v => !v)}>
            <UiIcon icon={SemIcons.sliders} size="xs" />{target.kind === 'element' ? '编辑文字' : '属性'}
          </Button>
        </HintTooltip>
      </>}>
      {expanded && <div className="el-inspector el-insp-body">
        {target.kind === 'element' && (
          <label className="el-field el-field-text">
            <span className="el-field-k">文字</span>
            <textarea className="el-insp-input" value={text} rows={Math.min(4, Math.max(1, text.split('\n').length))}
                      maxLength={2000} disabled={!canEdit || inspector.saving}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && changed) { e.preventDefault(); void inspector.applyText(text) }
                      }} />
          </label>
        )}
        <dl className="el-props">
          {target.kind === 'element' && <div><dt>元素</dt><dd>{target.element.id}</dd></div>}
          <div>
            <dt>时间</dt>
            <dd>
              {target.kind === 'element' && target.element.placement ? (
                <Button type="button" variant="ghost" size="xs" className="el-link num" title="跳到元素出现的第一帧"
                        onClick={() => inspector.seekTo(target.element.placement!.startFrame)}>
                  {timeOf(target.element.placement.startFrame)} – {timeOf(target.element.placement.endFrame)}
                </Button>
              ) : <span className="num">{timeOf(target.frame)}</span>}
            </dd>
          </div>
          <div>
            <dt>位置</dt>
            <dd className="num">
              {box
                ? `x ${pct(box.x)} · y ${pct(box.y)} · 宽 ${pct(box.w)} · 高 ${pct(box.h)}`
                : target.kind === 'point' ? `x ${pct(target.point.x)} · y ${pct(target.point.y)}` : '—'}
            </dd>
          </div>
          {inspector.version !== null && (
            <div>
              <dt>版本</dt>
              <dd>
                v{inspector.version}
                {inspector.declared ? <span className="el-ok"> · 已校验</span> : null}
                {!inspector.isLatest && <span className="el-dim"> · 历史版本</span>}
              </dd>
            </div>
          )}
        </dl>

        {/* 为什么不能直接改：一句话，不是红色报错 —— 交给 AI 仍然可用 */}
        {inspector.editBlocked && (target.kind !== 'element' || !inspector.declared || !inspector.isLatest) && (
          <p className="el-insp-note">{inspector.editBlocked}</p>
        )}
        {inspector.failure && (
          <NoticeBanner tone="error" title={inspector.failure.text}
            action={inspector.failure.reload ? { label: '重新读取', icon: 'refresh', onClick: inspector.reload } : undefined} />
        )}

        {target.kind === 'element' && (
          <div className="el-insp-actions">
            {inspector.saving ? (
              <span className="el-saving"><UiIcon icon={SemIcons.loading} size="xs" className="el-spin" />正在渲染新版本…</span>
            ) : (
              <>
                <Button type="button" variant="ghost" size="sm" className="el-btn" data-variant="ghost" disabled={!changed} onClick={() => setText(original)}>还原</Button>
                <Button type="button" variant="secondary" size="sm" className="el-btn" data-variant="primary" disabled={!changed || !canEdit}
                        title={canEdit ? '渲染并生成新版本 (Ctrl+Enter)' : inspector.editBlocked}
                        onClick={() => void inspector.applyText(text)}>应用修改</Button>
              </>
            )}
          </div>
        )}
      </div>}
    </AnnotationBar>
  )
}
