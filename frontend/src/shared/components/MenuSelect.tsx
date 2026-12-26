import { Fragment } from 'react'
import type * as React from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import '@/styles/menu-select.css'

export interface MenuOption {
  value: string
  label: string
  count?: number
  disabled?: boolean
  /** 分组名：相邻同组的选项归到一个小标题下（替代原生 <optgroup>） */
  group?: string
  /** 悬停提示（替代原生 <option title>） */
  title?: string
}

export interface MenuSelectProps {
  /** 按钮上的固定文字；为空时只显示当前值（排序用） */
  label: string
  value: string
  options: MenuOption[]
  onChange: (value: string) => void
  /** 「不限」对应的值：选中它时按钮不高亮、不显示值 */
  allValue?: string
  /** 即使处于 allValue 时也保留显示当前值文本 */
  alwaysShowValue?: boolean
  icon?: React.ReactNode
  /** 只显示图标（隐藏当前值文字与右侧箭头），如素材页的排序图标按钮；当前值放进 aria-label/title */
  iconOnly?: boolean
  /** 无边框的弱化样式（排序） */
  quiet?: boolean
  /** 表单字段样式：占满一行、左对齐值、右侧箭头（检查器、导入审阅里的字段） */
  field?: boolean
  /** 当前值不在选项里时按钮上显示的文字 */
  placeholder?: string
  /** 使用共享工具提示时，保留原有下拉按钮的键盘和焦点行为。 */
  hint?: React.ReactNode
  /** 按钮的悬停提示 */
  title?: string
  ariaLabel: string
  align?: 'start' | 'end'
  disabled?: boolean
  className?: string
}

/**
 * 全站单选下拉（替换原生 <select>）。由特效库原 FxMenuSelect 提出（已删除），样式见 styles/menu-select.css。
 * 用共享 DropdownMenu（radix）：Esc 关闭、方向键选择、焦点归还都由组件负责，弹出样式跟随主题。
 */
export function MenuSelect({ label, value, options, onChange, allValue, alwaysShowValue, icon, iconOnly, quiet, field, placeholder, hint, title, ariaLabel, align = 'start', disabled, className }: MenuSelectProps) {
  const selected = options.find((o) => o.value === value)
  const active = allValue !== undefined && value !== allValue
  const showValue = alwaysShowValue || allValue === undefined || active
  const cls = ['fm-menubtn', quiet && 'is-quiet', field && 'is-field', className].filter(Boolean).join(' ')
  return (
    <DropdownMenu>
      <HintTooltip enabled={hint != null} label={hint} side="top">
        <DropdownMenuTrigger asChild disabled={disabled}>
          <Button variant="ghost"
            type="button"
            className={cls}
            data-on={active ? '' : undefined}
            title={hint == null ? title : undefined}
            aria-label={`${ariaLabel}：${selected?.label ?? placeholder ?? ''}`}
          >
            {icon}
            {!iconOnly && label && <span className="fm-menubtn-label">{label}</span>}
            {!iconOnly && showValue && (selected || placeholder) && (
              <span className="fm-menubtn-value" data-sep={label ? '' : undefined} data-placeholder={selected ? undefined : ''}>
                {selected?.label ?? placeholder}
              </span>
            )}
            {!iconOnly && <UiIcon icon={SemIcons.collapse} size="xs" className="fm-menubtn-chev" aria-hidden="true" />}
          </Button>
        </DropdownMenuTrigger>
      </HintTooltip>
      <DropdownMenuContent align={align} className={field ? 'fm-menu fm-menu-field w-auto' : 'fm-menu w-auto min-w-44'}>
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((o, i) => (
            <Fragment key={o.value}>
              {o.group && o.group !== options[i - 1]?.group && (
                <DropdownMenuLabel className="fm-menu-group">{o.group}</DropdownMenuLabel>
              )}
              <DropdownMenuRadioItem value={o.value} disabled={o.disabled} title={o.title} className="fm-menu-item">
                <span className="fm-menu-text">{o.label}</span>
                {o.count !== undefined && <span className="fm-menu-count">{o.count}</span>}
              </DropdownMenuRadioItem>
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
