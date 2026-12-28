import { memo, useState } from 'react'
import { BaseEdge, EdgeLabelRenderer, getBezierPath, useReactFlow, type EdgeProps } from '@xyflow/react'

/**
 * 丝绸光流数据线（克制单色工业美学，拒绝花哨彩虹乱线）：
 * - 常态为极精致的单色丝线（随主题自适应冷银/深墨/松烟）；
 * - 悬停、选中或运行流动时点亮该数据类型的专属微光，并浮现端口标签与一键断开微钮。
 */
export const SignalEdge = memo(function SignalEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  selected,
  animated,
  markerEnd,
  data,
}: EdgeProps) {
  const [hovered, setHovered] = useState(false)
  const { deleteElements } = useReactFlow()
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.34,
  })
  const meta = (data ?? {}) as { portLabel?: string; live?: boolean; done?: boolean }
  const accentColor = typeof style?.stroke === 'string' ? style.stroke : 'var(--acc)'
  const active = Boolean(selected || hovered)
  const pulsing = Boolean(animated || meta.live)
  const displayStroke = active || pulsing ? accentColor : 'color-mix(in srgb, var(--tx) 26%, transparent)'

  return (
    <g
      className="wfe-signal-edge"
      data-active={active || undefined}
      data-pulsing={pulsing || undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <path d={path} fill="none" stroke="transparent" strokeWidth={18} className="react-flow__edge-interaction" />
      {(selected || pulsing) && (
        <path
          d={path}
          fill="none"
          stroke={accentColor}
          strokeWidth={selected ? 5 : 4}
          strokeOpacity={selected ? 0.18 : 0.14}
          strokeLinecap="round"
        />
      )}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        className="wfe-signal-base"
        style={{
          ...style,
          stroke: displayStroke,
          strokeWidth: selected ? 2 : hovered ? 1.85 : 1.4,
          opacity: selected ? 1 : hovered ? 0.96 : meta.done ? 0.85 : 1,
        }}
      />
      {pulsing && (
        <path
          d={path}
          fill="none"
          stroke={accentColor}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray="6 18"
          className="wfe-signal-pulse"
        />
      )}
      {(active && (meta.portLabel || selected)) && (
        <EdgeLabelRenderer>
          <span
            className="wfe-signal-pill nodrag nopan"
            data-selected={selected || undefined}
            style={{
              '--edge-color': accentColor,
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            } as React.CSSProperties}
          >
            {meta.portLabel && <span className="wfe-signal-tag"><i aria-hidden="true" />{meta.portLabel}</span>}
            {selected && (
              <button
                type="button"
                className="wfe-signal-cut"
                aria-label="断开连线"
                title="断开连线（Delete）"
                onClick={(e) => {
                  e.stopPropagation()
                  void deleteElements({ edges: [{ id }] })
                }}
              >
                ×
              </button>
            )}
          </span>
        </EdgeLabelRenderer>
      )}
    </g>
  )
})
