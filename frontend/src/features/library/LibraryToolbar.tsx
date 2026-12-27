import { useSearchShortcut } from '@/shared/hooks/useSearchShortcut'
import { useRef, type ReactNode } from 'react'
import { SearchField } from '@/shared/components/SearchField'
import { Button } from '@/shared/ui/button'
import './library-tabs.css'

interface LibraryToolbarProps {
  scope: ReactNode
  query: string
  setQuery: (value: string) => void
  searchLabel: string
  placeholder: string
  resultSelector: string
  filters?: ReactNode
  actions?: ReactNode
  summary?: ReactNode
  shortcutDisabled?: boolean
}

/** 只移动焦点。结果的预览、选择和投递由各库自己的控件处理。 */
export function LibraryToolbar({
  scope, query, setQuery, searchLabel, placeholder, resultSelector, filters, actions, summary, shortcutDisabled,
}: LibraryToolbarProps) {
  const search = useRef<HTMLInputElement>(null)
  useSearchShortcut(!shortcutDisabled, () => {
    const input = search.current
    if (input?.getClientRects().length && !input.closest('[inert], [aria-hidden="true"]')) input.focus()
  })

  return (
    <div className="lib-tools">
      <div className="lib-tools-row">
        <div className="lib-scope">{scope}</div>
        <SearchField inputRef={search} shortcutHint="/" value={query} onChange={setQuery}
          ariaLabel={searchLabel} placeholder={placeholder} onClear={() => setQuery('')}
          firstResult={input => input.closest('.lib-tools')?.parentElement?.querySelector<HTMLElement>(resultSelector)}
        />
        {filters && <div className="lib-filters">{filters}</div>}
        {actions && <div className="lib-actions">{actions}</div>}
      </div>
      {summary && <div className="lib-summary">{summary}</div>}
    </div>
  )
}

interface LibraryChoice<T extends string> {
  id: T
  label: string
  count?: number | string
  disabled?: boolean
}

/** 即时筛选的单选分组与进入多选的操作按钮使用不同样式。 */
export function LibraryChoices<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: LibraryChoice<T>[]
  onChange: (id: T) => void
}) {
  return (
    <div className="lib-choices" role="group" aria-label={label}>
      {options.map(option => (
        <Button key={option.id} type="button" variant="ghost" size="sm"
          disabled={option.disabled} aria-pressed={value === option.id} onClick={() => onChange(option.id)}>
          {option.label}
          {option.count !== undefined && <span className="num">{option.count}</span>}
        </Button>
      ))}
    </div>
  )
}
