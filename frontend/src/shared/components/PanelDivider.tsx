import { useEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '@/shared/hooks/useReducedMotion'
import { elasticPanelFeedback } from '@/shared/vendor/leibox/elastic-panel-resize/ElasticPanelResizeEngine.js'

type PanelDividerProps = {
  className: string
  label: string
  controls: string
  side: 'left' | 'right'
  width: number
  min: number
  max: number
  onPreview: (width: number | null) => void
  onCommit: (width: number) => void
  onReset: () => void
}

const straight = { offset: 0, bend: 0, stretch: 0 }

/** 两侧共享指针捕获、越界回弹和键盘操作。预览期间保留原宽度，松手后才提交。 */
export function PanelDivider({ className, label, controls, side, width, min, max, onPreview, onCommit, onReset }: PanelDividerProps) {
  const drag = useRef<{ id: number; startX: number; width: number; lastX: number; lastTime: number } | null>(null)
  const [feedback, setFeedback] = useState(straight)
  const sign = side === 'left' ? 1 : -1
  const clamp = (value: number) => Math.round(Math.max(min, Math.min(max, value)))
  // 10px 槽内为 5px 描边留边。向侧栏弯曲时，曲线中点最靠近文字，
  // 因此只允许它向外偏移 2px，剩下的拉力沿纵向释放。
  const outwardBend = Math.min(0, sign * feedback.bend)
  const shift = Math.max(-2 - outwardBend, sign * (feedback.offset + feedback.stretch))
  const x = 40 + sign * shift
  const stretch = Math.abs(feedback.stretch)

  useEffect(() => {
    // 收起栏位或切换视图时，原节点可能收不到 lostpointercapture。
    return () => { if (drag.current) onPreview(null) }
  }, [onPreview])

  function finish(id: number, clientX?: number) {
    const start = drag.current
    if (!start || id !== start.id) return
    drag.current = null
    setFeedback(straight)
    onPreview(null)
    if (clientX !== undefined && clientX !== start.startX) {
      onCommit(clamp(start.width + sign * (clientX - start.startX)))
    }
  }

  return (
    <div
      className={`fm-panel-divider ${className}`} role="separator" tabIndex={0}
      aria-label={label} aria-controls={controls} aria-orientation="vertical"
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { id: event.pointerId, startX: event.clientX, width, lastX: event.clientX, lastTime: event.timeStamp }
        onPreview(width)
      }}
      onPointerMove={event => {
        const start = drag.current
        if (!start || event.pointerId !== start.id) return
        const raw = start.width + sign * (event.clientX - start.startX)
        const bounded = clamp(raw)
        const speed = (event.clientX - start.lastX) / Math.max((event.timeStamp - start.lastTime) / 1000, .008)
        start.lastX = event.clientX
        start.lastTime = event.timeStamp
        onPreview(bounded)
        // 阻尼方向使用屏幕坐标，左右栏在同一拖动方向下保持一致。
        setFeedback(prefersReducedMotion() ? straight : elasticPanelFeedback(sign * raw, sign * bounded, speed))
      }}
      onPointerUp={event => finish(event.pointerId, event.clientX)}
      onPointerCancel={event => finish(event.pointerId)}
      onLostPointerCapture={event => finish(event.pointerId)}
      onDoubleClick={onReset}
      onKeyDown={event => {
        const step = sign * (event.shiftKey ? 48 : 16)
        if (event.key === 'Escape') {
          if (drag.current) {
            const { id } = drag.current
            finish(id)
            event.currentTarget.releasePointerCapture(id)
          } else onReset()
        } else if (drag.current) return
        else if (event.key === 'ArrowLeft') onCommit(clamp(width - step))
        else if (event.key === 'ArrowRight') onCommit(clamp(width + step))
        else if (event.key === 'Home') onCommit(min)
        else if (event.key === 'End') onCommit(max)
        else return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <svg viewBox="0 0 80 160" aria-hidden="true">
        <path d={`M${x} ${50 - stretch} Q${x + feedback.bend * 2} 80 ${x} ${110 + stretch}`} />
      </svg>
    </div>
  )
}
