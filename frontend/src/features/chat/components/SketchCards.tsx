import { useState, type CSSProperties } from 'react'
import { studioHttpApi } from '@/api'
import { Button } from '@/shared/ui/button'
import { sketchChoiceMessage } from '@/features/chat/model/sketchChoice'

export interface SketchItem { id: string; label: string; description?: string }

/** 样帧图片地址：按「任务 + 样帧 id」读，不经过任何文件路径（契约 skills.md §5）。 */
function sketchImageUrl(projectId: string, requestId: string, id: string): string {
  return studioHttpApi().http.url(
    `/projects/${encodeURIComponent(projectId)}/creation-jobs/${encodeURIComponent(requestId)}/sketches/${encodeURIComponent(id)}`)
}

/**
 * 方向样帧卡：Agent 按技能「出几张风格样帧让用户选」时渲染的静帧。
 *
 * 并排的样帧必须同尺寸、同裁切（前端设计原则「指认式表达」）：比例取第一张读到的图，
 * 其余按它 contain 进同样大小的框，不让尺寸差异冒充方案差异。
 * 点「用这个方向」等同于回复一条普通消息（`[sketch — id]` 开头），和提问卡答案走同一条路。
 *
 * @param interactive 还能不能选（这一轮已过去 / 正在制作时置灰）
 * @param chosenId    后面的用户消息已经选了哪张；有值时显示「已选」，其余变淡
 */
export function SketchCards({ projectId, requestId, sketches, interactive, chosenId, onChoose }: {
  projectId: string | null | undefined
  requestId: string | null | undefined
  sketches: SketchItem[]
  interactive: boolean
  chosenId?: string | null
  onChoose?: (message: string) => void
}) {
  const [ratio, setRatio] = useState<number | null>(null)
  const [broken, setBroken] = useState<Record<string, boolean>>({})
  if (!projectId || !requestId || sketches.length === 0) return null
  const single = sketches.length === 1
  return (
    <section className="sk-cards" aria-label="方向样帧" data-chosen={chosenId ? '' : undefined} data-single={single || undefined}>
      {/* 多张时才需要一行说明怎么选；只有一张就是「这一张行不行」，图下面的按钮本身就说清了 */}
      {!single && (
        <div className="sk-head">
          <span className="t-head">方向样帧</span>
          <span className="t-meta">{chosenId ? '已选方向' : `${sketches.length} 个方向，选一个继续`}</span>
        </div>
      )}
      <div className="sk-grid" style={ratio ? { '--sk-ar': String(ratio) } as CSSProperties : undefined}>
        {sketches.map((s, i) => {
          const chosen = chosenId === s.id
          return (
            <figure key={s.id} className="sk-card" data-chosen={chosen || undefined}
                    data-dim={chosenId && !chosen ? '' : undefined}>
              <div className="sk-frame">
                {broken[s.id] ? (
                  <span className="t-dim sk-missing">样帧读取失败</span>
                ) : (
                  <img src={sketchImageUrl(projectId, requestId, s.id)} alt={`方向 ${i + 1}：${s.label}`} loading="lazy"
                       onLoad={(e) => {
                         const img = e.currentTarget
                         if (!ratio && img.naturalWidth > 0 && img.naturalHeight > 0) setRatio(img.naturalWidth / img.naturalHeight)
                       }}
                       onError={() => setBroken((b) => ({ ...b, [s.id]: true }))} />
                )}
              </div>
              <figcaption className="sk-cap">
                <span className="sk-label t-body">{s.label}</span>
                {s.description ? <span className="t-meta sk-desc">{s.description}</span> : null}
                {chosen ? (
                  <span className="sk-chosen t-meta">✓ 已选这个方向</span>
                ) : (
                  <Button size="xs" variant={single ? 'default' : 'outline'} className="sk-pick" disabled={!interactive || Boolean(chosenId)}
                          onClick={() => onChoose?.(sketchChoiceMessage(s.id, s.label))}>
                    用这个方向
                  </Button>
                )}
              </figcaption>
            </figure>
          )
        })}
      </div>
    </section>
  )
}
