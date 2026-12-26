import { memo, useState } from 'react'
import type * as React from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Handle, NodeToolbar, Position } from '@xyflow/react'
import { ARTIFACT_KIND_MAP, WF_PORT_COLORS, defForNode, type WfPort, type WfPortType } from '@/features/workflow/model/workflowTemplates'
import { BUILTIN_ASSETS } from '@/features/assets/model/myAssets'
import { statusOf } from '@/shared/lib/status'
import { type FmNodeData, NODE_COPY, reviewProgress, ARTIFACT_STATUS_LABEL } from '@/features/workflow/model/editorNodes'
import { nodeCategory } from '@/features/workflow/model/nodeCategories'

function nodeRoleOf(defType: string): 'input' | 'stage' | 'review' | 'deliver' | 'doc' | 'gate' {
  if (defType === 'create') return 'stage'
  if (defType === 'review') return 'review'
  if (defType === 'delivery') return 'deliver'
  if (defType === 'gate') return 'gate'
  if (defType === 'artifact') return 'doc'
  return 'input'
}

/** 精密侧边接点（取代旧版臃肿的底部端口文字栏）：
 *  单进/单出直接垂直居中贴边；多端口均匀分布在左右侧翼，并以极细微标签贴边提示。
 *  实心核心 = 必需连接，空心环 = 可选连接（告别刺眼红星号）。 */
function pinPercent(index: number, total: number): number {
  if (total <= 1) return 50
  if (total === 2) return index === 0 ? 35 : 65
  const start = 24
  const span = 52
  return Math.round(start + (span * index) / (total - 1))
}

export function SidePins({ inputs, outputs }: { inputs: WfPort[]; outputs: WfPort[] }) {
  const showInLabels = inputs.length > 1
  const showOutLabels = outputs.length > 1
  return (
    <>
      {inputs.map((inp, i) => (
        <span
          key={`in:${inp.id}`}
          className="wfn-pin wfn-port in"
          data-type={inp.type}
          data-req={inp.required || undefined}
          style={{ top: `${pinPercent(i, inputs.length)}%`, '--port': WF_PORT_COLORS[inp.type] } as React.CSSProperties}
          title={`${inp.label}${inp.required ? '（必需）' : '（可选）'}`}
        >
          <Handle type="target" position={Position.Left} id={inp.id} className="wfn-handle" />
          {showInLabels && <span className="wfn-pin-tag">{inp.label}</span>}
        </span>
      ))}
      {outputs.map((out, i) => (
        <span
          key={`out:${out.id}`}
          className="wfn-pin wfn-port out"
          data-type={out.type}
          style={{ top: `${pinPercent(i, outputs.length)}%`, '--port': WF_PORT_COLORS[out.type] } as React.CSSProperties}
          title={out.label}
        >
          {showOutLabels && <span className="wfn-pin-tag">{out.label}</span>}
          <Handle type="source" position={Position.Right} id={out.id} className="wfn-handle" />
        </span>
      ))}
    </>
  )
}

export function NodeMark({ type }: { type: string }) {
  const icon =
    type === 'prompt' || type === 'artifact' ? SemIcons.file :
    type === 'refs' ? SemIcons.image :
    type === 'create' ? SemIcons.film :
    type === 'review' ? SemIcons.scan :
    type === 'capability' ? SemIcons.package :
    type === 'delivery' ? SemIcons.success :
    type === 'gate' ? SemIcons.flag : SemIcons.star
  return <span className="wfn-mark" data-kind={type} data-cat={nodeCategory(type)}><UiIcon icon={icon} size="xs" /></span>
}

const STATE_TEXT: Partial<Record<FmNodeData['status'], string>> = {
  idle: '未运行', pending: '排队中', awaiting_info: '待处理', completed: '已完成', skipped: '已跳过', failed: '失败',
}

/** 状态：圆点 + 文字 */
export function NodeState({ status, label }: { status: FmNodeData['status']; label?: string }) {
  const state = statusOf(status === 'completed' ? 'done' : status === 'running' ? 'running' : status === 'failed' ? 'failed' : status === 'awaiting_info' ? 'waiting' : 'idle')
  return <span className="wfn-state" data-s={status}><i className="fm-dot" data-s={state.s}/>{label ?? STATE_TEXT[status] ?? state.label}</span>
}



/**
 * 影棚器材化节点体系（按角色彻底分化视觉雕塑感，告别「白盒贴黑电视框 + 臃肿底栏」）：
 * - 供料（prompt / refs / capability）：极简横向灵感芯片卡（无冗余副标题，直显摘录/标签/拼片）；
 * - 制作与渲染（create）：极窄边导演光学监视器舞台（三主题原生光学底色，绝不生硬贴黑框）；
 * - 审片与修改（review）：精密分段刻度校验仪；
 * - 交付（delivery）：极简封片印章舱。
 */
export const FmNodeView = memo(function FmNodeView({ data, selected }: { data: FmNodeData; selected?: boolean }) {
  const pseudoNode = { type: data.defType, params: data.params }
  const def = defForNode(pseudoNode, { includeLegacy: true })
  if (!def) return null

  const role = nodeRoleOf(data.defType)
  const p = data.params
  const kind = data.defType === 'artifact' ? ARTIFACT_KIND_MAP[String(p.kind ?? '')] : undefined
  const copy = NODE_COPY[data.defType]
  const title = copy?.title ?? kind?.label ?? def.label
  const ev = data.gateEval
  const decision = ev?.stale ? 'confirmed-stale' : (ev?.decision ?? 'not-started')
  const running = data.status === 'running'
  const mappedSteps = Array.isArray(p.mappedSteps) ? p.mappedSteps.map(String).filter(Boolean) : []

  const toolbar = (data.onQuickRun || data.onQuickDuplicate || data.onQuickDelete) ? (
    <NodeToolbar isVisible={Boolean(selected)} position={Position.Top} offset={10} className="wfn-toolbar nodrag nopan">
      {data.onQuickRun && (
        <button
          type="button"
          className="wfn-tb-btn"
          aria-label={data.defType === 'gate' || data.defType === 'artifact' ? '评估此节点' : '单节点演示'}
          disabled={running}
          onClick={(e) => { e.stopPropagation(); data.onQuickRun?.() }}
        >
          <UiIcon icon={SemIcons.play} size="xs" />
          <span>{data.defType === 'gate' || data.defType === 'artifact' ? '评估' : '演示'}</span>
        </button>
      )}
      {data.onQuickDuplicate && (
        <button
          type="button"
          className="wfn-tb-btn"
          title="复制节点（⌘D）"
          aria-label="快捷复制节点"
          onClick={(e) => { e.stopPropagation(); data.onQuickDuplicate?.() }}
        >
          <UiIcon icon={SemIcons.copy} size="xs" />
        </button>
      )}
      {data.onQuickDelete && (
        <button
          type="button"
          className="wfn-tb-btn is-danger"
          title="删除节点（Delete）"
          aria-label="快捷删除节点"
          onClick={(e) => { e.stopPropagation(); data.onQuickDelete?.() }}
        >
          <UiIcon icon={SemIcons.trash} size="xs" />
        </button>
      )}
    </NodeToolbar>
  ) : null

  const renderContent = () => {
    if (data.defType === 'create') {
      return (
        <>
          {data.renderFile && <div className="wfn-stage-frame">
            <video className="wfn-output-video nodrag nowheel" src={data.renderFile} controls preload="metadata" aria-label="这个节点最近一次真实渲染的成片" />
          </div>}
          <div className="wfn-stage-chin">
            <span className="wfn-title-inline"><NodeMark type={data.defType} /><b>{title}</b></span>
            {data.status !== 'idle' && <NodeState status={data.status} label={data.executionLabel} />}
          </div>
          {!data.renderFile && <p className="wfn-stage-empty">{data.renderMode === 'demo' ? '未关联项目 · 仅演示' : '暂无渲染成片'}</p>}
        </>
      )
    }

    /* 2. 精密审片仪（审片与修改 — 分段校验刻度条，告别黑电视框） */
    if (data.defType === 'review') {
      const { checks, allQuestions, doneCount } = reviewProgress(p)
      const verdict = data.reviewMatches && checks.done && !checks.rework ? 'ok' : checks.rework && !checks.done ? 'rework' : 'pending'
      const verdictLabel = verdict === 'ok' ? '已通过' : verdict === 'rework' ? '需修改' : '待审片'
      const nextQuestion = allQuestions.find((q) => !checks[q]) ?? '全部质量项已核对完成'
      const issues = String(p.issues ?? '').trim()
      return (
        <div className="wfn-body-pad">
          <div className="wfn-row-head">
            <span className="wfn-title-inline">
              <NodeMark type={data.defType} />
              <b>{title}</b>
            </span>
            <span className="wfn-verdict" data-v={verdict}>
              <i aria-hidden="true" />
              {verdictLabel}
              {verdict === 'ok' && p.reviewedVersion != null && <em>v{String(p.reviewedVersion)}</em>}
            </span>
          </div>
          <div className="wfn-meter-wrap" aria-label={`审片检查项 ${doneCount}/${allQuestions.length}`}>
            <div className="wfn-meter-segs">
              {allQuestions.slice(0, 8).map((q, idx) => (
                <span key={idx} className="wfn-meter-seg" data-on={checks[q] || undefined} data-v={verdict} />
              ))}
            </div>
            <span className="wfn-mono-count">{doneCount}/{allQuestions.length}</span>
          </div>
          <p className="wfn-excerpt" data-empty={!issues && doneCount === 0 || undefined}>
            {issues || nextQuestion}
          </p>
        </div>
      )
    }

    /* 3. 封片印章舱（交付 — 雕塑感单行封片徽记，告别黑电视框） */
    if (data.defType === 'delivery') {
      const done = data.status === 'completed' && !data.executionLabel
      const note = String(p.notes ?? '').trim()
      return (
        <div className="wfn-deliver-pod" data-done={done || undefined}>
          <span className="wfn-seal" aria-hidden="true">
            <UiIcon icon={SemIcons.check} size="sm" />
          </span>
          <div className="wfn-deliver-copy">
            <div className="wfn-deliver-top">
              <b>{done ? '已封片交付' : '成片交付'}</b>
              {data.status !== 'idle' && <NodeState status={data.status} label={data.executionLabel} />}
            </div>
            <p className="wfn-deliver-note">{note || (done ? '最新成片已输出' : '审片通过后按该版本交付')}</p>
          </div>
        </div>
      )
    }

    /* 4. 供料灵感芯片卡（创作需求 / 素材参考 / 创作能力） */
    if (data.defType === 'prompt') {
      const text = String(p.text ?? '').trim()
      return (
        <div className="wfn-body-pad">
          <div className="wfn-row-head">
            <span className="wfn-title-inline">
              <NodeMark type={data.defType} />
              <b>{title}</b>
            </span>

          </div>
          <p className="wfn-quote" data-empty={!text || undefined}>
            {text || (String(p.promptScaffold ?? '').trim() ? '按预设需求骨架填写…' : '写下创作目标与画面要求…')}
          </p>
        </div>
      )
    }

    if (data.defType === 'refs') {
      const assets = ((p.assetIds as string[] | undefined) ?? [])
        .map((id) => BUILTIN_ASSETS.find((a) => a.id === id))
        .filter((a) => a?.thumbnailPath)
        .slice(0, 4)
      const requiredInputs = Array.isArray(p.requiredInputs)
        ? (p.requiredInputs as Array<{ label?: unknown } | string>)
            .map((x) => (typeof x === 'string' ? x : String(x?.label ?? '')))
            .filter(Boolean)
        : []
      const count = (Array.isArray(p.assetIds) ? p.assetIds.length : 0) + (Array.isArray(p.refSegmentIds) ? p.refSegmentIds.length : 0)
      return (
        <div className="wfn-body-pad">
          <div className="wfn-row-head">
            <span className="wfn-title-inline">
              <NodeMark type={data.defType} />
              <b>{title}</b>
            </span>
            <span className="wfn-meta-pill">{count > 0 ? `${count} 项` : '可选'}</span>
          </div>
          {assets.length > 0 ? (
            <div className="wfn-strip-thumbs" data-n={assets.length}>
              {assets.map((a) => <img key={a!.id} src={a!.thumbnailPath} alt={a!.name} />)}
            </div>
          ) : requiredInputs.length > 0 ? (
            <div className="wfn-tag-row">
              {requiredInputs.slice(0, 3).map((label, i) => <span key={i} className="wfn-tag">{label}</span>)}
              {requiredInputs.length > 3 && <span className="wfn-tag is-more">+{requiredInputs.length - 3}</span>}
            </div>
          ) : (
            <p className="wfn-excerpt" data-empty="true">{count ? '已选择引用，点击查看' : '未添加素材'}</p>
          )}
        </div>
      )
    }

    if (data.defType === 'capability') {
      const ids = (p.techniqueIds as string[] | undefined) ?? []
      return (
        <div className="wfn-body-pad">
          <div className="wfn-row-head">
            <span className="wfn-title-inline">
              <NodeMark type={data.defType} />
              <b>{title}</b>
            </span>
            <span className="wfn-meta-pill">{ids.length > 0 ? `${ids.length} 项` : '按需'}</span>
          </div>
          {ids.length > 0 ? (
            <div className="wfn-tag-row">
              {ids.slice(0, 3).map((id, i) => <span key={i} className="wfn-tag">{id}</span>)}
              {ids.length > 3 && <span className="wfn-tag is-more">+{ids.length - 3}</span>}
            </div>
          ) : (
            <p className="wfn-excerpt" data-empty="true">未指定专项技法，由模型自主调度</p>
          )}
        </div>
      )
    }

    /* 5. Structured 产物与检查点 */
    if (data.defType === 'gate') {
      return (
        <div className="wfn-body-pad">
          <div className="wfn-row-head">
            <span className="wfn-title-inline">
              <NodeMark type={data.defType} />
              <b>{title}</b>
            </span>
            <span className="wfn-gate-chip" data-d={decision}>
              {decision === 'confirmed' ? '已确认' : decision === 'confirmed-stale' ? '已变更' : decision === 'pending' ? '待确认' : '未开始'}
            </span>
          </div>
          <p className="wfn-excerpt">{ev?.blocked[0] || def.description}</p>
        </div>
      )
    }

    const summaryText = String(p.summary ?? p.notes ?? '').trim()
    const statusLabel = data.defType === 'artifact' ? (ARTIFACT_STATUS_LABEL[String(p.status ?? 'missing')] ?? String(p.status)) : undefined
    return (
      <div className="wfn-body-pad">
        <div className="wfn-row-head">
          <span className="wfn-title-inline">
            <NodeMark type={data.defType} />
            <b>{title}</b>
          </span>
          {statusLabel && <span className="wfn-meta-pill">{statusLabel}</span>}
        </div>
        <p className="wfn-excerpt" data-empty={!summaryText || undefined}>{summaryText || '还没有阶段产物'}</p>
      </div>
    )
  }

  return (
    <div
      className={`wfn wfn-${data.defType}${data.defType === 'artifact' ? ' is-doc' : ''}${data.defType === 'gate' ? ' is-gate' : ''}`}
      data-role={role}
      data-selected={selected || undefined}
      data-status={data.status}
      data-d={decision}
      data-cat={nodeCategory(data.defType)}
      data-multi-in={def.inputs.length > 1 || undefined}
    >
      {toolbar}
      {renderContent()}
      {mappedSteps.length > 0 && (
        <ul className="wfn-steps" aria-label="来自技能的步骤">
          {mappedSteps.slice(0, 3).map((s, i) => <li key={i}>{s}</li>)}
          {mappedSteps.length > 3 && <li className="wfn-steps-more">+{mappedSteps.length - 3} 项步骤</li>}
        </ul>
      )}
      <SidePins inputs={def.inputs} outputs={def.outputs} />
    </div>
  )
})

export function LaneView({ data }: { data: FmNodeData }) {
  const collapsed = !!data.params.collapsed
  return (
    <div className="wflane" data-collapsed={collapsed || undefined}>
      <div className="wflane-head">
        <b><span className="wflane-no">阶段 {Number(data.params.stage) + 1}</span> {String(data.params.label ?? '')}</b>
        <span className="wflane-q">{String(data.params.question ?? '')}</span>
        {data.laneSummary && <span className="wflane-sum">{data.laneSummary}</span>}
        <button
          type="button"
          className="wflane-toggle nodrag"
          onClick={(e) => {
            e.stopPropagation()
            data.onToggleLane?.()
          }}
          aria-expanded={!collapsed}
        >
          {collapsed ? '展开' : '折叠'}
        </button>
      </div>
    </div>
  )
}

export interface ConnectCandidate {
  key: string
  label: string
  sub: string
  defType: string
  params: Record<string, unknown>
  portId: string
}

export function ConnectMenuView({
  x,
  y,
  portType,
  fromSource,
  candidates,
  onPick,
  onClose,
  heading,
}: {
  x: number
  y: number
  portType?: WfPortType
  fromSource?: boolean
  candidates: ConnectCandidate[]
  onPick: (c: ConnectCandidate) => void
  onClose: () => void
  heading?: string
}) {
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const list = candidates.filter((c) => !needle || `${c.label} ${c.sub}`.toLowerCase().includes(needle))
  return (
    <div className="wfe-cmenu-backdrop" onMouseDown={onClose}>
      <div
        className="wfe-cmenu"
        style={{ left: x, top: y }}
        role="dialog"
        aria-label={heading ?? '快速添加节点'}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
      >
        <div className="wfe-cmenu-head">
          <span>{heading ?? (fromSource ? '接到下一步' : '从上一步接入')}</span>
          {portType && <em className="wfe-cmenu-port" style={{ '--port': WF_PORT_COLORS[portType] } as React.CSSProperties}>{portType}</em>}
          <button type="button" className="wfe-cmenu-close" aria-label="关闭" onClick={onClose}>
            <UiIcon icon={SemIcons.close} size="xs" />
          </button>
        </div>
        {candidates.length > 4 && (
          <label className="wfe-cmenu-search">
            <UiIcon icon={SemIcons.search} size="xs" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="筛选节点…" aria-label="筛选节点" />
          </label>
        )}
        <div className="wfe-cmenu-list">
          {list.length === 0 ? (
            <p className="wfe-cmenu-empty">没有可添加的节点</p>
          ) : (
            list.map((c) => (
              <button key={c.key} type="button" className="wfe-cmenu-item" onClick={() => onPick(c)}>
                <NodeMark type={c.defType} />
                <span>
                  <b>{c.label}</b>
                  <small>{c.sub}</small>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
