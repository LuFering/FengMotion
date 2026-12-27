/**
 * 多选模式的两个 UI 件：入口按钮 + 底部确认条。
 * 与 usePickMode 配对使用，三库共用（素材库 / 参考片库 / 特效库）。
 *
 * 风格沿用素材库的 .mya-pickbtn / .mya-pickbar，
 * 但用独立类名 .pk-*，避免依赖素材库的样式文件顺序。
 */
import type { PickMode } from './usePickMode'
import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'

/** 入口按钮：进入多选模式 */
export function PickButton({
  onClick, label = '选择', icon,
}: {
  onClick: () => void
  /** 按钮文字：素材 / 片段 / 特效 */
  label?: string
  icon?: ReactNode
}) {
  return (
    <Button variant="ghost" type="button" className="pk-btn" onClick={onClick}>
      {icon ?? <UiIcon icon={SemIcons.checkSquare} size="sm" className="pk-ico" />}
      选择{label}
    </Button>
  )
}

/** 底部确认条：报数 / 全选 / 取消 / 确认 */
export function PickBar({
  pick, visibleIds, onConfirm, noun = '项', extra, hint, confirmLabel,
}: {
  pick: PickMode
  visibleIds: string[]
  onConfirm: () => void
  noun?: string
  hint?: string
  confirmLabel?: string
  extra?: ReactNode
}) {
  const count = pick.selected.size
  const total = visibleIds.length
  const visibleCount = visibleIds.filter(id => pick.selected.has(id)).length
  const hidden = count - visibleCount
  const toggleAll = total > 0 && visibleCount === total
  return (
    <div className="pk-bar" role="region" aria-label="选择模式" data-count={count > 0 || undefined}>
      <span className="pk-bar-n" aria-live="polite">
        {count > 0 ? <>已选 <b>{count}</b> {noun}</> : <span className="pk-bar-hint">{hint ?? '点击卡片选择'}</span>}
        {hidden > 0 && <small>其中 {hidden} 项不在当前结果</small>}
      </span>
      {count > 0 && (!toggleAll || hidden > 0) && (
        <Button variant="ghost" type="button" className="pk-bar-all" onClick={pick.clear}>清空全部</Button>
      )}
      <Button variant="ghost" type="button" className="pk-bar-all" disabled={total === 0}
              onClick={() => toggleAll ? pick.deselect(visibleIds) : pick.selectAll(visibleIds)}>
        {toggleAll ? '取消当前全选' : `全选当前 ${total} 项`}
      </Button>
      {extra}
      <span className="pk-bar-sep" aria-hidden="true" />
      <Button variant="ghost" type="button" className="pk-bar-cancel" onClick={pick.exit}>取消</Button>
      <Button variant="ghost" type="button" className="pk-bar-ok" disabled={count === 0} onClick={onConfirm}>
        <UiIcon icon={SemIcons.checkSquare} size="sm" className="pk-ico" />
        {confirmLabel ?? `确认加入待发送${count > 0 ? `（${count}）` : ''}`}
      </Button>
    </div>
  )
}

/** 卡片左上角的选中框：只在多选模式里出现 */
export function PickCheck({ checked }: { checked: boolean }) {
  return (
    <span className="pk-check" data-on={checked || undefined} aria-hidden="true">
      {checked && <UiIcon icon={SemIcons.check} size="xs" strokeWidth={3} />}
    </span>
  )
}
