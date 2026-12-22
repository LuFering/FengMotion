import { useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Icon } from './AssetIcon'
import { LIBRARY_PAGE_SIZE } from '../model/assetPaging'

interface Props {
  page: number
  total: number
  busy: boolean
  onPage: (page: number) => void
}

/** 跳转到指定页，不需要逐次请求前面的页。 */
export function AssetPagination({ page, total, busy, onPage }: Props) {
  const [draft, setDraft] = useState<string | null>(null)
  const last = Math.ceil(total / LIBRARY_PAGE_SIZE)
  if (last <= 1) return null
  const start = (page - 1) * LIBRARY_PAGE_SIZE + 1
  const end = Math.min(total, page * LIBRARY_PAGE_SIZE)
  const jump = (number: number) => {
    setDraft(null)
    if (number !== page && number > 0 && number <= last) onPage(number)
  }
  return (
    <nav className="mya-pager" aria-label="素材分页" aria-busy={busy}>
      <span className="mya-page-range" aria-live="polite" aria-atomic="true">
        {start.toLocaleString()}–{end.toLocaleString()} <span>共 {total.toLocaleString()} 项</span>
      </span>
      <div className="mya-page-controls">
        <Button type="button" variant="ghost" size="sm" className="mya-page-end" disabled={busy || page <= 1}
          aria-label="第一页" onClick={() => jump(1)}>首页</Button>
        <Button type="button" variant="ghost" size="icon-sm" disabled={busy || page <= 1}
          aria-label="上一页" onClick={() => jump(page - 1)}><Icon name="chevron-left" /></Button>
        <label className="mya-page-number">
          <input type="text" inputMode="numeric" aria-label="前往页码" value={draft ?? page}
            title={'输入 1 到 ' + last + ' 的页码后按回车'} maxLength={String(last).length}
            onFocus={event => event.currentTarget.select()}
            onChange={event => setDraft(event.target.value.replace(/[^0-9]/g, ''))}
            onBlur={() => setDraft(null)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                if (draft) jump(Math.max(1, Math.min(last, Number(draft))))
                event.currentTarget.blur()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                event.currentTarget.blur()
              }
            }} />
          <span aria-hidden="true">/</span><span aria-label={'共 ' + last + ' 页'}>{last}</span>
        </label>
        <Button type="button" variant="ghost" size="icon-sm" disabled={busy || page >= last}
          aria-label="下一页" onClick={() => jump(page + 1)}><Icon name="chevron-right" /></Button>
        <Button type="button" variant="ghost" size="sm" className="mya-page-end" disabled={busy || page >= last}
          aria-label="最后一页" onClick={() => jump(last)}>末页</Button>
      </div>
    </nav>
  )
}
