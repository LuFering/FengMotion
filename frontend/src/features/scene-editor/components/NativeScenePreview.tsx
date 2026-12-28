import { ErrorState } from '@/shared/components/fm/ErrorState'
import { useEffect, useRef, useState } from 'react'
import { Player, type PlayerRef } from '@remotion/player'
import { SceneComposition } from './SceneComposition'
import { valueAt } from '@/features/scene-editor/model/keyframes'
import type { SceneDocument } from '@/features/scene-editor/model/types'
import { resolveDocument } from '@/features/scene-editor/services/sceneEditorService'
export function NativeScenePreview({
  document,
  time,
  selected,
  onSelect,
  onMove,
  onGestureStart,
  onTime,
  playing,
  onEnded,
}: {
  document: SceneDocument
  time: number
  playing: boolean
  onEnded: () => void
  selected: string | null
  onSelect: (id: string) => void
  onMove: (id: string, x: number, y: number) => void
  onGestureStart: () => void
  onTime: (seconds: number) => void
}) {
  const [resolved, setResolved] = useState<SceneDocument | null>(null)
  const [error, setError] = useState('')
  const [size, setSize] = useState({ width: 0, height: 0 })
  const host = useRef<HTMLDivElement>(null)
  const player = useRef<PlayerRef>(null)
  const dragging = useRef<{
    id: string
    x: number
    y: number
    px: number
    py: number
    started: boolean
  } | null>(null)
  useEffect(() => {
    let active = true
    void resolveDocument(document)
      .then((doc) => {
        if (active) {
          setResolved(doc)
          setError('')
        }
      })
      .catch((e) => active && setError(String(e)))
    return () => {
      active = false
    }
  }, [document])
  useEffect(() => {
    const el = host.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const p = player.current
    if (!p) return
    if (playing) void p.play()
    else p.pause()
  }, [playing, resolved?.id])
  useEffect(() => {
    const p = player.current
    if (p && !p.isPlaying()) {
      const target = Math.min(
        Math.round(time * document.fps),
        Math.round(document.durationSeconds * document.fps) - 1,
      )
      if (p.getCurrentFrame() !== target) p.seekTo(target)
    }
  }, [time, document.fps, document.durationSeconds, resolved?.id])
  useEffect(() => {
    const p = player.current
    if (!p) return
    const handler = ({ detail }: { detail: { frame: number } }) => {
      if (p.isPlaying()) onTime(detail.frame / document.fps)
    }
    p.addEventListener('frameupdate', handler)
    p.addEventListener('ended', onEnded)
    return () => {
      p.removeEventListener('frameupdate', handler)
      p.removeEventListener('ended', onEnded)
    }
  }, [document.fps, resolved, onTime, onEnded])
  const scale = Math.min(size.width / document.width, size.height / document.height) || 0
  return (
    <div ref={host} className="se-native-host">
      {error ? (
        <div className="se-message">
          <ErrorState title="场景预览加载失败" body={error} />
        </div>
      ) : (
        resolved && (
          <div
            className="se-native-canvas"
            style={{ width: document.width * scale, height: document.height * scale }}
          >
            <Player
              ref={player}
              component={SceneComposition}
              inputProps={{ document: resolved }}
              compositionWidth={document.width}
              compositionHeight={document.height}
              fps={document.fps}
              durationInFrames={Math.max(1, Math.round(document.durationSeconds * document.fps))}
              acknowledgeRemotionLicense
              style={{ width: '100%', height: '100%' }}
            />
            <div className="se-layer-overlay">
              {document.layers
                .filter((l) => l.visible && l.kind !== 'audio' && time >= l.start && time < l.end)
                .map((layer) => {
                  /* 选框按画布边界裁切：图层伸出画布时，框只画画布内的部分，四条边都看得见。
                     旋转或缩放的图层仍按原框绘制，由画布层的 overflow 裁掉。 */
                  const x = valueAt(layer, 'x', time), y = valueAt(layer, 'y', time)
                  const rot = valueAt(layer, 'rotation', time), zoom = valueAt(layer, 'scale', time)
                  const plain = rot === 0 && zoom === 1
                  const left = plain ? Math.max(0, x) : x
                  const top = plain ? Math.max(0, y) : y
                  const right = plain ? Math.min(document.width, x + layer.width) : x + layer.width
                  const bottom = plain ? Math.min(document.height, y + layer.height) : y + layer.height
                  const clipped = x < 0 || y < 0 || x + layer.width > document.width || y + layer.height > document.height
                  return (
                  <button
                    key={layer.id}
                    type="button"
                    aria-label={`选择图层：${layer.name}`}
                    data-selected={selected === layer.id}
                    data-clipped={clipped || undefined}
                    style={{
                      left: left * scale,
                      top: top * scale,
                      width: Math.max(0, right - left) * scale,
                      height: Math.max(0, bottom - top) * scale,
                      transform: plain ? undefined : `rotate(${rot}deg) scale(${zoom})`,
                      opacity: valueAt(layer, 'opacity', time),
                      transformOrigin: `${layer.transformOriginX}% ${layer.transformOriginY}%`,
                    }}
                    onClick={() => onSelect(layer.id)}
                    onPointerDown={(e) => {
                      onSelect(layer.id)
                      if (layer.locked) return
                      e.currentTarget.setPointerCapture(e.pointerId)
                      dragging.current = {
                        id: layer.id,
                        x: layer.x,
                        y: layer.y,
                        px: e.clientX,
                        py: e.clientY,
                        started: false,
                      }
                    }}
                    onPointerMove={(e) => {
                      const drag = dragging.current
                      if (drag) {
                        if (!drag.started) {
                          if (Math.hypot(e.clientX - drag.px, e.clientY - drag.py) < 2) return
                          onGestureStart()
                          drag.started = true
                        }
                        onMove(
                          drag.id,
                          Math.round(drag.x + (e.clientX - drag.px) / scale),
                          Math.round(drag.y + (e.clientY - drag.py) / scale),
                        )
                      }
                    }}
                    onPointerUp={() => {
                      dragging.current = null
                    }}
                    onPointerCancel={() => {
                      dragging.current = null
                    }}
                  >
                    {selected === layer.id && (
                      <span>
                        {layer.name}
                        {layer.locked ? ' · 已锁定' : ''}
                        {clipped ? ' · 部分在画布外' : ''}
                      </span>
                    )}
                  </button>
                  )
                })}
            </div>
          </div>
        )
      )}
    </div>
  )
}
