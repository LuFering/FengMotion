import { useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * 数值输入：编辑中的文字单独存一份草稿。
 *
 * <p>为什么不能直接受控写回：打到一半的「-」「.」「」会被 Number() 读成 0 或 NaN，
 * 原来的实现会立刻把图层写成 0，并且每打一个字就记一个撤销点。</p>
 * <ul>
 *   <li>草稿能解析成有限数字时才写回（越界按上下限夹住）；</li>
 *   <li>失焦时草稿无效则回退到当前值；Esc 放弃本次输入；Enter 提交；</li>
 *   <li>上下方向键按步长增减（Shift ×10）。</li>
 * </ul>
 */
const PARTIAL = /^-?\d*\.?\d*$/

function format(value: number) {
  return Number.isFinite(value) ? String(Number(value.toFixed(3))) : '0'
}

export function NumberField({
  label,
  value,
  onChange,
  min = -8192,
  max = 8192,
  step = 1,
}: {
  label: string
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  step?: number
}) {
  const [draft, setDraft] = useState(() => format(value))
  const editing = useRef(false)
  /* 聚焦时的值：边打边写回，Esc 要能回到这里（同字段连续改动在编辑器里合并为一个撤销点） */
  const startValue = useRef(value)
  /* Esc 触发的失焦不能再提交旧闭包里的草稿 */
  const cancelling = useRef(false)
  /* 外部值变化（撤销、拖动、换图层）且不在编辑时，草稿跟随 */
  useEffect(() => {
    if (!editing.current) setDraft(format(value))
  }, [value])
  const clamp = (n: number) => Math.min(max, Math.max(min, n))
  const commit = (text: string) => {
    if (text.trim() === '' || text === '-' || text === '.' || text === '-.') return false
    const n = Number(text)
    if (!Number.isFinite(n)) return false
    const next = clamp(n)
    if (next !== value) onChange(next)
    return true
  }
  const invalid = draft !== format(value) && !(draft.trim() !== '' && Number.isFinite(Number(draft)))
  return (
    <label className="se-field">
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        aria-invalid={invalid || undefined}
        className="tabular-nums"
        value={draft}
        onFocus={() => { editing.current = true; startValue.current = value }}
        onChange={(e) => {
          const text = e.target.value.replace(/[，。]/g, (c) => (c === '，' ? ',' : '.')).replace(/\s/g, '')
          if (!PARTIAL.test(text)) return
          setDraft(text)
          commit(text)
        }}
        onBlur={() => {
          editing.current = false
          if (cancelling.current) { cancelling.current = false; return }
          /* 无效或越界：回退到实际写入的值，用户看到的就是生效的值 */
          setDraft(format(commit(draft) ? clamp(Number(draft)) : value))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            if (value !== startValue.current) onChange(startValue.current)
            setDraft(format(startValue.current))
            editing.current = false
            cancelling.current = true
            e.currentTarget.blur()
          } else if (e.key === 'Enter') {
            e.currentTarget.blur()
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)
            const next = clamp(Number((value + delta).toFixed(6)))
            setDraft(format(next))
            if (next !== value) onChange(next)
          }
        }}
      />
    </label>
  )
}

export function Group({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="se-property-group" open={open}>
      <summary>{title}</summary>
      <div>{children}</div>
    </details>
  )
}
