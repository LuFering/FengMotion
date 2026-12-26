import { useState, type CSSProperties } from 'react'
import { formatEffortLabel } from '@/features/harness/model/harnesses'
import { Button } from '@/shared/ui/button'
import { Slider } from '@/shared/ui/slider'

interface Props {
  efforts: string[]
  value?: string
  onChange: (effort?: string) => void
}

/** 拖动时只预览位置，放手才提交最近的真实档位。默认档表示让引擎自行决定。 */
export function ReasoningSlider({ efforts, value, onChange }: Props) {
  const [preview, setPreview] = useState<number | null>(null)
  const fallback = efforts.find(v => v.toLowerCase() === 'default') ?? ''
  const stops = [...new Set([fallback, ...efforts])]
  const current = stops.indexOf(value ?? fallback)
  const last = stops.length - 1
  if (last < 1) return null

  const position = preview ?? Math.max(0, current)
  const index = Math.round(position)
  const labels = stops.map(stop => formatEffortLabel(stop) || '默认')
  const select = (next: number) => {
    setPreview(null)
    onChange(stops[Math.min(last, Math.max(0, Math.round(next)))] || undefined)
  }
  return (
    <div className="wc-reasoning" style={{ '--stops': stops.length, '--level': position / last } as CSSProperties}>
      <div>推理强度</div>
      <div className="wc-reasoning-rail" data-dragging={preview !== null || undefined}>
        <Slider min={0} max={last} value={[position]} step={0.01}
          aria-label="推理强度" aria-valuetext={labels[index]}
          onValueChange={([next]) => setPreview(next)}
          onValueCommit={([next]) => select(next)}
          onPointerCancel={() => setPreview(null)}
          onLostPointerCapture={() => setPreview(null)}
          onKeyDownCapture={event => {
            const offsets: Record<string, number> = {
              ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1,
              PageUp: 1, PageDown: -1, Home: -last, End: last,
            }
            if (!(event.key in offsets)) return
            event.preventDefault()
            event.stopPropagation()
            select(index + offsets[event.key])
          }}
        />
        <div className="wc-reasoning-dots" aria-hidden="true">
          {stops.map(stop => <i key={stop} />)}
        </div>
      </div>
      <div className="wc-reasoning-stops">
        {stops.map((stop, i) => (
          <Button type="button" key={stop} variant="ghost" size="xs" aria-pressed={index === i}
            onClick={() => select(i)}>
            <span>{labels[i]}</span>
          </Button>
        ))}
      </div>
    </div>
  )
}
