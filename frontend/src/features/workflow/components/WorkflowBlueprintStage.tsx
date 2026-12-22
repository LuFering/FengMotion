import { memo } from 'react'
import { NODE_COPY } from '@/features/workflow/model/editorNodes'
import { layeredLayout } from '@/features/workflow/model/graphLayout'
import {
  ARTIFACT_KIND_MAP,
  defForNode,
  type WfEdgeInstance,
  type WfNodeInstance,
} from '@/features/workflow/model/workflowTemplates'
import type { WorkflowDef } from '@/features/workflow/services/workflowService'
import type { SkillWorkflowSummary } from '@/api/skillWorkflow'

export type BlueprintStateKey = 'done' | 'running' | 'waiting' | 'failed' | 'idle'

function clipLabel(text: string, max = 9): string {
  const s = text.trim()
  if (s.length <= max) return s
  return `${s.slice(0, max - 1)}…`
}

function nodeTitle(node: WfNodeInstance): string {
  const custom = typeof node.params.title === 'string' && node.params.title.trim()
    ? node.params.title.trim()
    : typeof node.params.label === 'string' && node.params.label.trim()
      ? node.params.label.trim()
      : ''
  if (custom) return custom
  return (
    NODE_COPY[node.type]?.title
    ?? (node.type === 'artifact' ? ARTIFACT_KIND_MAP[String(node.params.kind ?? '')]?.label : undefined)
    ?? defForNode(node, { includeLegacy: true })?.label
    ?? node.type
  )
}

function stepTone(status?: string): BlueprintStateKey {
  switch (status) {
    case 'completed': return 'done'
    case 'running': return 'running'
    case 'awaiting_confirmation':
    case 'needs_input': return 'waiting'
    case 'failed':
    case 'cancelled': return 'failed'
    default: return 'idle'
  }
}

export type WorkflowArchetype = 'blank' | 'steps' | 'stages' | 'loop' | 'spine'

export function workflowArchetypeOf(workflow: Pick<WorkflowDef, 'nodes' | 'edges' | 'path' | 'sourceGraphMode'>): WorkflowArchetype {
  const items = workflow.nodes.filter((n) => n.type !== 'lane')
  if (!items.length) return 'blank'
  if (workflow.sourceGraphMode === 'steps-v1') return 'steps'
  if (workflow.path === 'structured' || items.length > 8) return 'stages'
  const byId = new Map(items.map((n) => [n.id, n]))
  const hasLoop = workflow.edges.some((e) => {
    const s = byId.get(e.source)
    const t = byId.get(e.target)
    return s?.type === 'review' && t?.type === 'create'
  })
  if (hasLoop) return 'loop'
  return 'spine'
}

/** 配方匣左侧 24×16 拓扑结构剪影图标，不塞入难以辨认的微型文字 */
export const WorkflowArchetypeGlyph = memo(function WorkflowArchetypeGlyph({
  workflow,
}: {
  workflow: Pick<WorkflowDef, 'nodes' | 'edges' | 'path' | 'sourceGraphMode'>
}) {
  const kind = workflowArchetypeOf(workflow)
  if (kind === 'blank') {
    return (
      <svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" aria-hidden="true">
        <rect x="4" y="2.5" width="16" height="11" rx="2.5" strokeDasharray="2.5 2.5" />
      </svg>
    )
  }
  if (kind === 'steps') {
    return (
      <svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
        <line x1="3" y1="8" x2="21" y2="8" />
        <circle cx="4.5" cy="8" r="2" fill="currentColor" />
        <circle cx="11.5" cy="8" r="2.1" />
        <path d="M18.5 5.4L21 8l-2.5 2.6L16 8Z" />
      </svg>
    )
  }
  if (kind === 'stages') {
    return (
      <svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
        <rect x="2.5" y="2.5" width="5" height="11" rx="1.2" />
        <rect x="9.5" y="2.5" width="5" height="11" rx="1.2" />
        <rect x="16.5" y="2.5" width="5" height="11" rx="1.2" />
      </svg>
    )
  }
  if (kind === 'loop') {
    return (
      <svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
        <circle cx="3.5" cy="7.5" r="2" />
        <rect x="8.5" y="4" width="7" height="7" rx="1.6" />
        <circle cx="20.5" cy="7.5" r="2" />
        <path d="M5.5 7.5h3M15.5 7.5h3" />
        <path d="M15.5 11.2c0 2.5-3.6 2.8-3.6 0" strokeDasharray="1.6 1.6" />
      </svg>
    )
  }
  return (
    <svg width="24" height="16" viewBox="0 0 24 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <circle cx="4" cy="8" r="2" />
      <rect x="9" y="5" width="6" height="6" rx="1.5" />
      <circle cx="20" cy="8" r="2" />
      <path d="M6 8h3M15 8h3" />
    </svg>
  )
})

/* ── 1. GitHub 技能步骤轨（steps-v1）───────────────────────────── */
function SkillStepsBlueprint({
  items,
  liveSummary,
}: {
  items: WfNodeInstance[]
  liveSummary?: SkillWorkflowSummary
}) {
  const summaryMap = new Map((liveSummary?.steps ?? []).map((s) => [s.id, s]))
  const steps = items.map((node, idx) => {
    const stepId = typeof node.params.stepId === 'string' ? node.params.stepId : node.id
    const sum = summaryMap.get(stepId) ?? summaryMap.get(node.id)
    return {
      id: node.id,
      index: idx + 1,
      title: clipLabel(nodeTitle(node), 7),
      checkpoint: Boolean(sum?.checkpoint ?? node.params.checkpoint),
      tone: stepTone(sum?.status),
    }
  })

  const visible = steps.slice(0, 5)
  const overflow = Math.max(0, steps.length - visible.length)
  const count = visible.length + (overflow > 0 ? 1 : 0)
  const cardW = 104
  const gap = count > 1 ? Math.min(26, Math.floor((632 - count * cardW) / Math.max(1, count - 1))) : 0
  const totalW = count * cardW + Math.max(0, count - 1) * gap
  const startX = Math.round((660 - totalW) / 2)
  const midY = 92

  // 计算激活轨最右端点
  let activeIdx = -1
  visible.forEach((s, i) => {
    if (s.tone === 'done' || s.tone === 'running' || s.tone === 'waiting') activeIdx = i
  })

  return (
    <svg className="wfh-bp-svg" viewBox="0 0 660 184" fill="none" aria-hidden="true">
      {count > 1 && (
        <>
          <line
            x1={startX + cardW / 2}
            y1={midY}
            x2={startX + totalW - cardW / 2}
            y2={midY}
            className="wfh-bp-wire"
          />
          {activeIdx > 0 && (
            <line
              x1={startX + cardW / 2}
              y1={midY}
              x2={startX + activeIdx * (cardW + gap) + cardW / 2}
              y2={midY}
              className="wfh-bp-wire is-active"
            />
          )}
        </>
      )}

      {visible.map((step, i) => {
        const x = startX + i * (cardW + gap)
        const isCurrent = step.tone === 'running' || step.tone === 'waiting'
        const num = String(step.index).padStart(2, '0')
        if (step.checkpoint) {
          const cx = x + cardW / 2
          return (
            <g key={step.id} className="wfh-bp-step" data-tone={step.tone}>
              <path
                d={`M${cx} ${midY - 30} L${cx + 30} ${midY} L${cx} ${midY + 30} L${cx - 30} ${midY} Z`}
                className="wfh-bp-diamond"
              />
              <text x={cx} y={midY + 3.5} textAnchor="middle" className="wfh-bp-node-label">检查点</text>
              <text x={cx} y={midY + 46} textAnchor="middle" className="wfh-bp-sub">{step.title}</text>
            </g>
          )
        }
        const h = isCurrent ? 74 : 58
        const y = midY - h / 2
        return (
          <g key={step.id} className="wfh-bp-step" data-tone={step.tone}>
            <rect
              x={x}
              y={y}
              width={cardW}
              height={h}
              rx={isCurrent ? 11 : 9}
              className={isCurrent ? 'wfh-bp-node is-focus' : 'wfh-bp-node'}
            />
            <text x={x + 11} y={y + 18} className="wfh-bp-mono">
              {num} · {step.tone === 'done' ? 'DONE' : step.tone === 'running' ? 'RUN' : step.tone === 'waiting' ? 'WAIT' : step.tone === 'failed' ? 'ERR' : 'STEP'}
            </text>
            <circle cx={x + cardW - 13} cy={y + 15} r="3.4" className="wfh-bp-dot" data-tone={step.tone} />
            <text x={x + 11} y={y + (isCurrent ? 41 : 39)} className="wfh-bp-node-label">{step.title}</text>
            {isCurrent && (
              <>
                <rect x={x + 11} y={y + 53} width={cardW - 22} height="4.5" rx="2.25" className="wfh-bp-meter-bg" />
                <rect x={x + 11} y={y + 53} width={Math.round((cardW - 22) * 0.62)} height="4.5" rx="2.25" className="wfh-bp-meter-fill" />
              </>
            )}
          </g>
        )
      })}

      {overflow > 0 && (
        <g>
          <rect
            x={startX + visible.length * (cardW + gap)}
            y={midY - 24}
            width={cardW}
            height={48}
            rx="10"
            className="wfh-bp-node is-dashed"
          />
          <text
            x={startX + visible.length * (cardW + gap) + cardW / 2}
            y={midY + 4}
            textAnchor="middle"
            className="wfh-bp-sub"
          >
            +{overflow} 后续步骤
          </text>
        </g>
      )}
    </svg>
  )
}

/* ── 2. 分阶段评估（structured 或多节点）───────────────────────── */
function StructuredBlueprint({
  items,
  edges,
  stateKey,
}: {
  items: WfNodeInstance[]
  edges: WfEdgeInstance[]
  stateKey: BlueprintStateKey
}) {
  // 按真实 stage 属性或层级列聚合成 2~3 个阶段柱
  const buckets = new Map<number, WfNodeInstance[]>()
  let hasExplicitStage = false
  for (const n of items) {
    const def = defForNode(n, { includeLegacy: true })
    const st = typeof n.params.stage === 'number' ? n.params.stage : def?.stage
    if (typeof st === 'number') {
      hasExplicitStage = true
      const arr = buckets.get(st) ?? []
      arr.push(n)
      buckets.set(st, arr)
    }
  }

  let columns: Array<{ label: string; nodes: WfNodeInstance[]; hasGate: boolean }> = []
  if (hasExplicitStage && buckets.size > 0) {
    const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a - b)
    const stageNames = ['设定', '制作', '校审', '交付']
    columns = sortedKeys.slice(0, 3).map((key, idx) => {
      const list = buckets.get(key) ?? []
      const hasGate = list.some((n) => n.type === 'gate')
      const isDeliveryStage = idx === Math.min(2, sortedKeys.length - 1) && list.some((n) => n.type === 'delivery')
      const stageTitle = isDeliveryStage ? '交付' : (stageNames[idx] ?? `阶段 ${idx + 1}`)
      return {
        label: `STAGE 0${idx + 1} · ${stageTitle}`,
        nodes: list.filter((n) => n.type !== 'gate'),
        hasGate,
      }
    })
  } else {
    const laid = layeredLayout(items, edges, { width: 100, height: 40, colGap: 30, rowGap: 16 })
    const byCol = new Map<number, WfNodeInstance[]>()
    for (const n of items) {
      const c = Math.min(2, Math.floor((laid.positions[n.id]?.x ?? 0) / 130))
      const arr = byCol.get(c) ?? []
      arr.push(n)
      byCol.set(c, arr)
    }
    const keys = Array.from(byCol.keys()).sort((a, b) => a - b)
    columns = keys.map((k, idx) => ({
      label: `STAGE 0${idx + 1}`,
      nodes: (byCol.get(k) ?? []).filter((n) => n.type !== 'gate'),
      hasGate: (byCol.get(k) ?? []).some((n) => n.type === 'gate'),
    }))
  }

  const colCount = Math.max(1, columns.length)
  const colW = 172
  const gap = 42
  const totalW = colCount * colW + (colCount - 1) * gap
  const startX = Math.round((660 - totalW) / 2)

  return (
    <svg className="wfh-bp-svg" viewBox="0 0 660 184" fill="none" aria-hidden="true">
      {columns.map((col, idx) => {
        const x = startX + idx * (colW + gap)
        const shown = col.nodes.slice(0, 2)
        const extra = Math.max(0, col.nodes.length - shown.length)
        const nextX = x + colW + gap
        const midGapX = x + colW + gap / 2

        return (
          <g key={col.label}>
            <rect x={x} y={24} width={colW} height={136} rx="11" className="wfh-bp-stage-col" />
            <text x={x + 12} y={42} className="wfh-bp-mono">{col.label}</text>

            {shown.map((n, rIdx) => (
              <g key={n.id}>
                <rect
                  x={x + 12}
                  y={55 + rIdx * 36}
                  width={colW - 24}
                  height={28}
                  rx="7"
                  className={idx === colCount - 1 && stateKey === 'done' ? 'wfh-bp-node is-done' : 'wfh-bp-node'}
                />
                <text x={x + 22} y={72.5 + rIdx * 36} className="wfh-bp-node-label">
                  {clipLabel(nodeTitle(n), 11)}
                </text>
              </g>
            ))}

            {extra > 0 && (
              <text x={x + 14} y={144} className="wfh-bp-sub">+{extra} 个节点</text>
            )}

            {idx < colCount - 1 && (
              <>
                <line x1={x + colW} y1={92} x2={nextX} y2={92} className="wfh-bp-wire" />
                <path
                  d={`M${midGapX} 83 L${midGapX + 9} 92 L${midGapX} 101 L${midGapX - 9} 92 Z`}
                  className="wfh-bp-diamond"
                  data-done={stateKey === 'done' || undefined}
                />
              </>
            )}
          </g>
        )
      })}
    </svg>
  )
}

/* ── 3. 自由创作导演台（prompt-first 硬件轮廓 + 丝线拓扑）───────── */
function PromptFirstBlueprint({
  items,
  edges,
  stateKey,
}: {
  items: WfNodeInstance[]
  edges: WfEdgeInstance[]
  stateKey: BlueprintStateKey
}) {
  const inputTypes = new Set(['prompt', 'refs', 'capability'])
  const inputs = items.filter((n) => inputTypes.has(n.type))
  const createNode = items.find((n) => n.type === 'create')
  const reviewNode = items.find((n) => n.type === 'review')
  const deliveryNode = items.find((n) => n.type === 'delivery')

  // 若是标准自由创作主干（含 create 节点），使用与无界画布同源的剧场硬件轮廓
  if (createNode) {
    const isRunning = stateKey === 'running'
    const isDone = stateKey === 'done'
    const hasReview = Boolean(reviewNode)
    const hasDelivery = Boolean(deliveryNode)
    const hasLoop = Boolean(
      reviewNode && edges.some((e) => e.source === reviewNode.id && e.target === createNode.id),
    )

    const visibleInputs = inputs.slice(0, 3)
    const resLabel = typeof createNode.params.resolution === 'string' && createNode.params.resolution.trim()
      ? createNode.params.resolution.trim().toUpperCase()
      : '1080P'
    const modeLabel = createNode.params.mode === 'demo' ? '演示' : '正式'
    const checklist = Array.isArray(reviewNode?.params.checklist) ? reviewNode.params.checklist.length : 5
    const litSegs = isDone ? 5 : isRunning ? 3 : 0

    // 动态横向居中排布（有审片与无审片都保持黄金均衡）
    const inputX = hasReview ? 26 : 68
    const inputW = 112
    const monX = hasReview ? 210 : 254
    const monW = 156
    const revX = 426
    const revW = 110
    const delX = hasReview ? 566 : 474
    const delW = hasReview ? 70 : 104

    const inputYs = visibleInputs.length === 1
      ? [78]
      : visibleInputs.length === 2
        ? [52, 104]
        : [30, 78, 126]

    return (
      <svg className="wfh-bp-svg" viewBox="0 0 660 184" fill="none" aria-hidden="true">
        {/* Input → Monitor silk wires */}
        {visibleInputs.map((inp, idx) => {
          const sy = inputYs[idx] + 14
          const ty = visibleInputs.length === 1 ? 92 : visibleInputs.length === 2 ? (idx === 0 ? 78 : 106) : (76 + idx * 16)
          const sx = inputX + inputW
          const tx = monX
          const mx = (sx + tx) / 2
          const active = idx === 0 && (isRunning || isDone)
          return (
            <path
              key={`in-${inp.id}`}
              d={`M${sx} ${sy} C${mx} ${sy}, ${mx} ${ty}, ${tx} ${ty}`}
              className={active ? 'wfh-bp-wire is-active' : 'wfh-bp-wire'}
            />
          )
        })}

        {/* Monitor → Review / Delivery */}
        {hasReview ? (
          <path
            d={`M${monX + monW} 92 C${monX + monW + 30} 92, ${revX - 30} 92, ${revX} 92`}
            className={isRunning ? 'wfh-bp-wire is-active is-flow' : isDone ? 'wfh-bp-wire is-active' : 'wfh-bp-wire'}
          />
        ) : hasDelivery ? (
          <path
            d={`M${monX + monW} 92 L${delX} 92`}
            className={isRunning ? 'wfh-bp-wire is-active is-flow' : isDone ? 'wfh-bp-wire is-active' : 'wfh-bp-wire'}
          />
        ) : null}

        {/* Review → Delivery */}
        {hasReview && hasDelivery && (
          <path
            d={`M${revX + revW} 82 C${revX + revW + 16} 82, ${delX - 16} 78, ${delX} 78`}
            className={isDone ? 'wfh-bp-wire is-active' : 'wfh-bp-wire'}
          />
        )}

        {/* Review → Create return loop */}
        {hasLoop && (
          <g>
            <path
              d={`M${revX + revW / 2} 122 C${revX + revW / 2} 160, ${monX + monW / 2} 160, ${monX + monW / 2} 138`}
              className="wfh-bp-wire is-dashed"
            />
            <rect x={Math.round((monX + monW / 2 + revX + revW / 2) / 2) - 22} y="145" width="44" height="17" rx="8.5" className="wfh-bp-loop-pill" />
            <text x={Math.round((monX + monW / 2 + revX + revW / 2) / 2)} y="156.5" textAnchor="middle" className="wfh-bp-sub">返工</text>
          </g>
        )}

        {/* Left slim hardware input chips */}
        {visibleInputs.map((inp, idx) => {
          const y = inputYs[idx]
          const portIdx = inp.type === 'prompt' ? '1' : inp.type === 'refs' ? '2' : '3'
          return (
            <g key={inp.id}>
              <rect x={inputX} y={y} width={inputW} height="28" rx="8" className="wfh-bp-node" />
              <circle cx={inputX + 13} cy={y + 14} r="3" className="wfh-bp-port" data-port={portIdx} />
              <text x={inputX + 23} y={y + 17.5} className="wfh-bp-node-label">{clipLabel(nodeTitle(inp), 6)}</text>
              <circle cx={inputX + inputW} cy={y + 14} r="2.6" className={idx === 0 && (isRunning || isDone) ? 'wfh-bp-pin is-active' : 'wfh-bp-pin'} />
            </g>
          )
        })}

        {/* Center 16:9 Optical Cinema Monitor */}
        <g>
          <rect
            x={monX}
            y="38"
            width={monW}
            height="100"
            rx="11"
            className={isRunning ? 'wfh-bp-node is-focus' : 'wfh-bp-node'}
          />
          <rect x={monX + 9} y="47" width={monW - 18} height="60" rx="6" className="wfh-bp-screen" />
          {/* Rule-of-thirds optical reticle */}
          <line x1={monX + 55} y1="47" x2={monX + 55} y2="107" className="wfh-bp-reticle" />
          <line x1={monX + 101} y1="47" x2={monX + 101} y2="107" className="wfh-bp-reticle" />
          <line x1={monX + 9} y1="67" x2={monX + monW - 9} y2="67" className="wfh-bp-reticle" />
          <line x1={monX + 9} y1="87" x2={monX + monW - 9} y2="87" className="wfh-bp-reticle" />
          <circle cx={monX + monW / 2} cy="77" r="9" className="wfh-bp-reticle" />
          <circle cx={monX + monW / 2} cy="77" r="2.2" className={isRunning ? 'wfh-bp-pin is-active' : 'wfh-bp-pin'} />
          <text x={monX + 16} y="58" className="wfh-bp-mono">MONITOR · {resLabel}</text>

          <circle cx={monX + 15} cy="122" r="3" className={isRunning ? 'wfh-bp-pin is-active' : 'wfh-bp-dot'} data-tone={stateKey} />
          <text x={monX + 24} y="125.5" className="wfh-bp-node-label is-strong">{clipLabel(nodeTitle(createNode), 7)}</text>
          <text x={monX + monW - 11} y="125" textAnchor="end" className="wfh-bp-mono">{modeLabel}</text>

          <circle cx={monX + monW} cy="92" r="2.7" className={isRunning || isDone ? 'wfh-bp-pin is-active' : 'wfh-bp-pin'} />
        </g>

        {/* Review Quality Instrument */}
        {reviewNode && (
          <g>
            <rect x={revX} y="62" width={revW} height="60" rx="10" className="wfh-bp-node" />
            <text x={revX + 12} y="81" className="wfh-bp-node-label">{clipLabel(nodeTitle(reviewNode), 6)}</text>
            {[0, 1, 2, 3, 4].map((seg) => (
              <rect
                key={seg}
                x={revX + 12 + seg * 17}
                y="92"
                width="14"
                height="5"
                rx="2.5"
                className={seg < litSegs ? 'wfh-bp-meter-fill' : 'wfh-bp-meter-bg'}
              />
            ))}
            <text x={revX + 12} y="111" className="wfh-bp-mono">
              {litSegs > 0 ? `${litSegs} / ${Math.max(5, checklist)} 项检视` : `${checklist} 项审片标准`}
            </text>
            <circle cx={revX} cy="92" r="2.6" className={isRunning || isDone ? 'wfh-bp-pin is-active' : 'wfh-bp-pin'} />
            {hasDelivery && <circle cx={revX + revW} cy="82" r="2.5" className={isDone ? 'wfh-bp-pin is-active' : 'wfh-bp-pin'} />}
          </g>
        )}

        {/* Master Seal Delivery Pod */}
        {deliveryNode && (
          <g>
            <rect
              x={delX}
              y={hasReview ? 56 : 70}
              width={delW}
              height="44"
              rx="22"
              className={isDone ? 'wfh-bp-node is-done' : 'wfh-bp-node'}
            />
            <circle cx={delX + 20} cy={hasReview ? 78 : 92} r="7" className="wfh-bp-seal-ring" />
            <path
              d={`M${delX + 17} ${hasReview ? 78 : 92} l2 2 4-4`}
              className="wfh-bp-seal-check"
            />
            <text x={delX + 34} y={hasReview ? 81.5 : 95.5} className="wfh-bp-node-label">
              {hasReview ? '交付' : clipLabel(nodeTitle(deliveryNode), 5)}
            </text>
          </g>
        )}
      </svg>
    )
  }

  // 非标准自由拼装工作流：使用分层布局渲染硬件节点胶囊
  const laid = layeredLayout(items, edges, { width: 120, height: 40, colGap: 48, rowGap: 20 })
  const padX = 28
  const padY = 24
  const vbW = Math.max(460, laid.width + padX * 2)
  const vbH = Math.max(160, laid.height + padY * 2)

  return (
    <svg className="wfh-bp-svg" viewBox={`0 0 ${vbW} ${vbH}`} fill="none" aria-hidden="true">
      {edges.map((e) => {
        const a = laid.positions[e.source]
        const b = laid.positions[e.target]
        if (!a || !b) return null
        const sx = a.x + padX + 120
        const sy = a.y + padY + 20
        const tx = b.x + padX
        const ty = b.y + padY + 20
        const mx = (sx + tx) / 2
        return <path key={e.id} d={`M${sx} ${sy} C${mx} ${sy}, ${mx} ${ty}, ${tx} ${ty}`} className="wfh-bp-wire" />
      })}
      {items.map((n) => {
        const p = laid.positions[n.id]
        if (!p) return null
        const x = p.x + padX
        const y = p.y + padY
        return (
          <g key={n.id}>
            <rect x={x} y={y} width="120" height="40" rx="9" className="wfh-bp-node" />
            <text x={x + 14} y={y + 24} className="wfh-bp-node-label">{clipLabel(nodeTitle(n), 8)}</text>
          </g>
        )
      })}
    </svg>
  )
}

export const WorkflowBlueprintStage = memo(function WorkflowBlueprintStage({
  workflow,
  liveSummary,
  stateKey,
}: {
  workflow: WorkflowDef
  liveSummary?: SkillWorkflowSummary
  stateKey: BlueprintStateKey
}) {
  const items = workflow.nodes.filter((n) => n.type !== 'lane')

  if (!items.length) {
    return (
      <div className="wfh-bp-blank" aria-hidden="true">
        <div className="wfh-bp-blank-frame">
          <span className="wfh-bp-blank-title">空白画布</span>
          <span className="wfh-bp-blank-sub">进入画布后，点击底部「+ 节点」或双击空白处开始编排</span>
        </div>
      </div>
    )
  }

  if (workflow.sourceGraphMode === 'steps-v1') {
    return <SkillStepsBlueprint items={items} liveSummary={liveSummary} />
  }

  if (workflow.path === 'structured' || items.length > 8) {
    return <StructuredBlueprint items={items} edges={workflow.edges} stateKey={stateKey} />
  }

  return <PromptFirstBlueprint items={items} edges={workflow.edges} stateKey={stateKey} />
})
