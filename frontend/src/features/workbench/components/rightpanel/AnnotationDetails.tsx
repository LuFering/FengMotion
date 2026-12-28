import { useContext, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { HintTooltip } from '@/shared/ui/tooltip'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { createImeTracker } from '@/features/chat/model/imeEnter'
import type { SessionDraft } from '@/features/chat/model/draft/draftTypes'
import { AnnotationItemsContext } from '../../hooks/modify-target/useAnnotationItems'
import { noteInstructions } from '../../model/annotationItems'

/** 直接复用目标详情的范围行，不在输入区或轨道上增加常驻工具。 */
export function AnnotationDetails({ draft, close }: { draft: SessionDraft; close: () => void }) {
  const actions = useContext(AnnotationItemsContext)
  const [ime] = useState(() => createImeTracker())
  const [edit, setEdit] = useState<{
    index: number; text: string; remove: boolean; snapshot: SessionDraft['targetSnapshot']
  } | null>(null)
  const [error, setError] = useState('')
  const snapshot = draft.targetSnapshot
  if (edit && edit.snapshot !== snapshot) setEdit(null)
  const labels = snapshot?.sourceNotes?.entries.map(entry => entry.description || entry.src)
    ?? snapshot?.timelineNotes?.entries.map(entry => entry.label || '选区')
  if (!labels || !actions) return null

  function attempt(action: () => void) {
    setError('')
    try { action() } catch (e) { setError(e instanceof Error ? e.message : '未能更新批注。') }
  }
  function save() {
    if (!edit || !actions) return
    attempt(() => {
      actions.change(edit.index, edit.remove ? null : edit.text)
      close()
    })
  }
  const buttons = [
    ['编辑', SemIcons.edit], ['重选', SemIcons.scan], ['删除', SemIcons.trash],
  ] as const
  const last = labels.length === 1
  return <div className="grid min-w-0 gap-1 text-left" onKeyDown={event => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && edit) {
      event.preventDefault()
      event.stopPropagation()
      setEdit(null)
      setError('')
    }
  }}>
    {labels.map((label, index) => {
      const number = index + 1
      const active = edit?.index === index
      const entry = snapshot?.timelineNotes?.entries[index]
      const box = entry?.bbox
      const title = box
        ? `区域 · ${Math.round((box.x + box.w / 2) * 100)}%, ${Math.round((box.y + box.h / 2) * 100)}%`
        : entry?.clipIdentity?.clipName || label
      return <div key={index} className="min-w-0">
        <div className="flex min-w-0 items-center">
          <HintTooltip label={label}>
            <span className="min-w-0 flex-1 truncate">[{number}] {title}</span>
          </HintTooltip>
          {!edit && buttons.map(([name, icon]) => {
            const cancelling = name === '重选' && actions.picking?.index === index
            const title = (cancelling ? '取消重选' : name) + '第' + number + '条批注'
            return <HintTooltip key={name} label={title}>
              <Button type="button" size="icon-xs" variant="ghost" aria-label={title}
                onClick={() => attempt(() => {
                  if (cancelling) { actions.cancel(); close(); return }
                  if (name === '重选') { actions.start(index); close(); return }
                  if (name === '删除') { setEdit({ index, snapshot, text: '', remove: true }); return }
                  setEdit({ index, snapshot, text: noteInstructions(draft)[index], remove: false })
                })}>
                <UiIcon icon={icon} size="xs" />
              </Button>
            </HintTooltip>
          })}
        </div>
        {active && <div className="mt-1 grid gap-1">
          {edit.remove
            ? <span>{last ? (snapshot?.intentAction === 'query' ? '删除最后一条批注并移除引用？' : '删除最后一条批注并改回整片？') : `删除第 ${number} 条批注并重新编号？`}</span>
            : <Textarea autoFocus rows={3} className="max-h-32 resize-none text-[13px] md:text-[13px]"
                aria-label={`第${number}条修改要求`} value={edit.text}
                onChange={e => { setEdit({ ...edit, text: e.target.value }); setError('') }}
                onCompositionStart={ime.start} onCompositionEnd={ime.end}
                onKeyDown={e => {
                  if (ime.isSubmitEnter(e.nativeEvent)) {
                    e.preventDefault()
                    e.stopPropagation()
                    if (!e.repeat) save()
                  }
                }} />}
          <div className="flex justify-end gap-1">
            <Button type="button" size="xs" variant="ghost" onClick={() => { setEdit(null); setError('') }}>取消</Button>
            <Button type="button" size="xs" disabled={!edit.remove && !edit.text.trim()} onClick={save}>
              {edit.remove ? '确认删除' : '保存'}
            </Button>
          </div>
        </div>}
      </div>
    })}
    {error && <span role="alert" className="text-[var(--bad)]">{error}</span>}
  </div>
}
