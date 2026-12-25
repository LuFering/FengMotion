import { useState } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { CATEGORY_ICON, clipLabel, clipTime } from '@/features/workbench/components/timeline/timelineDisplay'
import type { SpanElement } from '@/features/workbench/model/timelineGroups'
import { shortSrc } from '@/features/workbench/model/liveEdit'

/**
 * 时间选区里有哪些元素：选区胶囊上的「N 个元素」，点开列出来，
 * 点一个就跳过去选中它。
 *
 * <p>弹层挂在 #pane-flow 里，才能用工作台的颜色和主题（挂到 body 上就读不到）。</p>
 */
export function SpanElements({ span, elements, fps, onPick }: {
  span: { start: number; end: number }
  elements: SpanElement[]
  fps: number | undefined
  onPick: (element: SpanElement) => void
}) {
  const [open, setOpen] = useState(false)
  const host = typeof document !== 'undefined' ? document.getElementById('pane-flow') : null

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        {/* 「N 个元素」改为图标 + 数字，文字放悬停（R5-F2）：窄窗下胶囊里只留时间也不截断 */}
        <button type="button" className="wb-tl-action-btn wb-tl-span-count" aria-label={`选区里有 ${elements.length} 个元素`} title={`选区里有 ${elements.length} 个元素，点开查看`}>
          <UiIcon icon={SemIcons.layers} size="xs" />
          <span className="num">{elements.length}</span>
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal container={host ?? undefined}>
        <PopoverPrimitive.Content className="wb-tl-span-pop" side="bottom" align="center" sideOffset={8} collisionPadding={12}>
          <div className="wb-tl-span-pop-head">
            <span>{clipTime(span.start, fps)} – {clipTime(span.end, fps)}</span>
            <em>{elements.length} 个元素</em>
          </div>
          <ul className="wb-tl-span-list">
            {elements.length === 0 && <li className="wb-tl-span-none">这段时间里没有识别到元素</li>}
            {elements.map((e) => {
              const { lead, sub } = clipLabel(e)
              return (
                <li key={e.key}>
                  <button type="button" data-cat={e.category} onClick={() => { onPick(e); setOpen(false) }}>
                    <UiIcon icon={CATEGORY_ICON[e.category]} size="xs" />
                    <span className="wb-tl-span-name">{lead}{sub ? <small>{sub}</small> : null}</span>
                    <span className="wb-tl-span-at">{e.src ? shortSrc(e.src) : clipTime(e.start, fps)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
