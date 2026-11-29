import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { File01, Film01, Image01, Headphones01 } from '@untitledui/icons'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { skillWorkflowArtifactUrl } from '@/api/skillWorkflow'
import { artifactViewKind } from '../model/sourceSkillArtifacts'
import { stepViewStatus, type SourceStepView } from '../model/sourceSkillWorkflow'
import { sourceStepTitle, sourceStepOutputKind, SOURCE_OUTPUT_LABEL, sourceOutputLabel } from '../model/sourceStepPresentation'

export interface SourceCardData extends Record<string, unknown> {
  view: SourceStepView
  selected?: boolean
  current?: boolean
  projectId?: string | null
  reverse?: boolean
  onSelect: (id: string) => void
}

export const SourceStepCard = memo(function SourceStepCard({ data }: NodeProps) {
  const { view, selected, current, projectId, reverse, onSelect } = data as SourceCardData
  const state = stepViewStatus(view.status)
  const kind = sourceStepOutputKind(view)
  const Icon = { document: File01, image: Image01, video: Film01, audio: Headphones01 }[kind]
  const image = view.artifacts.find(a => artifactViewKind(a.path) === 'image')
  return <div className="ssw-card wfn" data-selected={selected || undefined} data-status={view.status}
    data-current={current || undefined} role="button" tabIndex={0} aria-pressed={selected}
    aria-label={`第 ${view.index + 1} 步 ${view.title}，${state.label}`}
    onClick={() => onSelect(view.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(view.id) } }}>
    <div className="ssw-card-heading">
      <span className="wfn-mark"><UiIcon icon={Icon} size="sm" /></span>
      <span className="ssw-card-titles"><b className="ssw-card-title" title={view.title}>{sourceStepTitle(view.title)}</b><span>{SOURCE_OUTPUT_LABEL[kind]}</span></span>
      <span className="ssw-card-num">{String(view.index + 1).padStart(2, '0')}</span>
    </div>
    <div className="ssw-card-window" data-kind={kind}>
      {image && projectId ? <img src={skillWorkflowArtifactUrl(projectId, view.id, image.path)} alt={`${sourceStepTitle(view.title)}的实际成果`} loading="lazy" />
        : <><span className="ssw-window-caption">{view.artifacts.length ? '已交成果' : '本步产出'}</span>
          <ul>{(view.artifacts.length ? view.artifacts.map(a => a.path.split('/').pop() ?? a.path) : view.outputs).slice(0, 3).map((value, i) =>
            <li key={i}><UiIcon icon={File01} size="xs"/><span title={value}>{sourceOutputLabel(value)}</span></li>)}</ul>
          {!view.outputs.length && !view.artifacts.length && <p>按这一步的要求准备成果</p>}
        </>}
      {view.artifacts.length > 0 && <span className="ssw-artifact-count">{view.artifacts.length} 份成果</span>}
    </div>
    <div className="ssw-card-footer">
      <span className="ssw-card-status" data-s={state.s}><i className="fm-dot" data-s={state.s}/>{current && ['pending','not_started'].includes(view.status) ? '从这里开始' : state.label}</span>
      {view.checkpoint && <span className="ssw-card-confirm" title="成果做好后，等待你确认"><UiIcon icon={SemIcons.check} size="xs"/>确认点</span>}
    </div>
    <Handle id="in" type="target" position={reverse ? Position.Right : Position.Left} isConnectable={false} className="ssw-handle" />
    <Handle id="out" type="source" position={reverse ? Position.Left : Position.Right} isConnectable={false} className="ssw-handle" />
    <Handle id="top" type="target" position={Position.Top} isConnectable={false} className="ssw-handle" />
    <Handle id="bottom" type="source" position={Position.Bottom} isConnectable={false} className="ssw-handle" />
  </div>
})
