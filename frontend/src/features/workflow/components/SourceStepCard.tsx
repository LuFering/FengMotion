import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { File01, Film01, Image01, Headphones01, Check } from '@untitledui/icons'
import { UiIcon } from '@/shared/icons/UiIcon'
import { skillWorkflowArtifactUrl } from '@/api/skillWorkflow'
import { artifactViewKind } from '../model/sourceSkillArtifacts'
import { stepViewStatus, type SourceStepView } from '../model/sourceSkillWorkflow'
import { sourceStepTitle, sourceStepOutputKind, SOURCE_OUTPUT_LABEL, sourceOutputLabel } from '../model/sourceStepPresentation'
import type { SourceStepPortMask } from '../model/sourceSkillGraph'

export interface SourceCardData extends Record<string, unknown> {
  view: SourceStepView
  selected?: boolean
  current?: boolean
  projectId?: string | null
  reverse?: boolean
  ports?: SourceStepPortMask
  onSelect: (id: string) => void
}

export const SourceStepCard = memo(function SourceStepCard({ data }: NodeProps) {
  const { view, selected, current, projectId, reverse, ports, onSelect } = data as SourceCardData
  const state = stepViewStatus(view.status)
  const kind = sourceStepOutputKind(view)
  const Icon = { document: File01, image: Image01, video: Film01, audio: Headphones01 }[kind]
  const image = view.artifacts.find((a) => artifactViewKind(a.path) === 'image')
  const video = view.artifacts.find((a) => artifactViewKind(a.path) === 'video')
  const audio = view.artifacts.find((a) => artifactViewKind(a.path) === 'audio')
  const items = view.artifacts.length
    ? view.artifacts.map((a) => a.path.split('/').pop() ?? a.path)
    : view.outputs
  const visibleItems = items.slice(0, kind === 'video' ? 2 : 3)
  const extraCount = Math.max(0, items.length - visibleItems.length)
  const isStartable = current && (view.status === 'pending' || view.status === 'not_started')
  const isSkipped = view.status === 'completed' && !!view.skippedReason
  const statusText = isSkipped ? '已跳过' : isStartable ? '当前待开始' : state.label
  const actionCue = view.status === 'awaiting_confirmation'
    ? '待你确认'
    : isStartable
      ? '开始这一步'
      : isSkipped
        ? '已跳过'
        : view.artifacts.length > 0
          ? `${view.artifacts.length} 份成果`
          : ''

  return (
    <div
      className="ssw-card wfn"
      data-selected={selected || undefined}
      data-status={view.status}
      data-state={state.s}
      data-kind={kind}
      data-current={current || undefined}
      data-skipped={isSkipped || undefined}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`第 ${view.index + 1} 步 ${view.title}，${statusText}`}
      onClick={() => onSelect(view.id)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(view.id) } }}
    >
      <div className="ssw-card-heading">
        <span className="ssw-step-badge" data-s={state.s} data-current={isStartable || undefined}>
          {state.s === 'done' ? <UiIcon icon={Check} size="xs" /> : String(view.index + 1).padStart(2, '0')}
        </span>
        <span className="ssw-card-titles">
          <b className="ssw-card-title" title={view.title}>{sourceStepTitle(view.title)}</b>
          <span className="ssw-card-sub">
            <UiIcon icon={Icon} size="xs" />
            <span>{SOURCE_OUTPUT_LABEL[kind]}</span>
          </span>
        </span>
        {view.checkpoint && (
          <span className="ssw-card-cp" data-s={state.s} title="成果完成后，等待你确认再继续">
            <i aria-hidden="true" />确认点
          </span>
        )}
      </div>

      <div className="ssw-card-window" data-kind={kind} data-has-media={!!(image && projectId) || undefined}>
        {image && projectId ? (
          <>
            <img src={skillWorkflowArtifactUrl(projectId, view.id, image.path)} alt={`${sourceStepTitle(view.title)}的实际成果`} loading="lazy" />
            <span className="ssw-media-pill">{view.artifacts.length} 份成果</span>
          </>
        ) : video && projectId ? (
          <div className="ssw-screen-preview">
            <span className="ssw-screen-glyph" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9.5 7.5v9l7-4.5z" /></svg></span>
            <span className="ssw-screen-name" title={video.path}>{video.path.split('/').pop()}</span>
          </div>
        ) : audio && projectId ? (
          <div className="ssw-audio-preview">
            <span className="ssw-audio-bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>
            <span className="ssw-audio-name" title={audio.path}>{audio.path.split('/').pop()}</span>
          </div>
        ) : kind === 'video' ? (
          <div className="ssw-window-video-empty">
            <span className="ssw-screen-glyph is-muted" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9.5 7.5v9l7-4.5z" /></svg></span>
            <ul>
              {visibleItems.map((value, i) => (
                <li key={i} title={value}><span>{sourceOutputLabel(value)}</span></li>
              ))}
              {!visibleItems.length && <li className="is-empty"><span>生成本步视频或审阅样片</span></li>}
            </ul>
          </div>
        ) : (
          <div className="ssw-window-list">
            {kind === 'image' && <svg className="ssw-corner-marks" viewBox="0 0 240 94" aria-hidden="true"><path d="M10 20V10h10M220 10h10v10M230 74v10h-10M20 84H10V74" /></svg>}
            {kind === 'audio' && <span className="ssw-audio-hint" aria-hidden="true"><i /><i /><i /><i /></span>}
            {visibleItems.length > 0 ? (
              <ul>
                {visibleItems.map((value, i) => (
                  <li key={i}>
                    <i className="ssw-item-dot" aria-hidden="true" />
                    <span title={value}>{sourceOutputLabel(value)}</span>
                  </li>
                ))}
                {extraCount > 0 && <li className="ssw-list-more">还有 {extraCount} 项产物</li>}
              </ul>
            ) : (
              <p className="ssw-window-placeholder">按本步要求准备成果</p>
            )}
          </div>
        )}
      </div>

      <div className="ssw-card-footer">
        <span className="ssw-card-status" data-s={state.s} data-current={isStartable || undefined}>
          <i className="fm-dot" data-s={isStartable ? 'running' : state.s} />
          {statusText}
        </span>
        {actionCue && <span className="ssw-card-cue" data-s={state.s} data-current={isStartable || undefined}>{actionCue}</span>}
      </div>

      <Handle id="in" type="target" position={reverse ? Position.Right : Position.Left} isConnectable={false} className="ssw-handle" data-used={ports?.in || undefined} />
      <Handle id="out" type="source" position={reverse ? Position.Left : Position.Right} isConnectable={false} className="ssw-handle" data-used={ports?.out || undefined} />
      <Handle id="top" type="target" position={Position.Top} isConnectable={false} className="ssw-handle" data-used={ports?.top || undefined} />
      <Handle id="bottom" type="source" position={Position.Bottom} isConnectable={false} className="ssw-handle" data-used={ports?.bottom || undefined} />
    </div>
  )
})
