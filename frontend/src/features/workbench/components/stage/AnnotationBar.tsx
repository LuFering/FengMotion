import { AnnotationItemsContext } from '../../hooks/modify-target/useAnnotationItems'
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { createImeTracker } from '@/features/chat/model/imeEnter'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { placeAnnotationBar } from '../../model/annotationPlacement'
import type { AnnotationActions, AnnotationTarget } from '../../model/annotation'
import '../../styles/workbench/live-edit.css'

type Bounds = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>
interface EditorProps {
  anchor: Bounds
  stage?: Bounds | null
  label: string
  hasTarget: boolean
  canAppend?: boolean
  add: (text: string, current: () => boolean, append?: boolean, sendNow?: boolean) => Promise<boolean> | boolean
  quickEdit?: boolean
  hidden?: boolean
  timeline?: boolean
  compact?: ReactNode
  time: string
  disabled: boolean
  tools: ReactNode
  children?: ReactNode
  close: () => void
  collapse: () => void
  expanded: boolean
}

/** 实时和成片的唯一批注入口。单处批注可直接发出，追加、重选和替换先回到草稿。 */
export function AnnotationBar({ target, actions, ...props }: Omit<EditorProps, 'label' | 'hasTarget' | 'add' | 'timeline' | 'compact'> & {
  target: AnnotationTarget
  actions: AnnotationActions
}) {
  return <AnnotationEditor {...props} label={target.label} hasTarget={actions.hasTarget}
    canAppend={target.source ? actions.canAppendSource : actions.canAppend}
    add={(text, current, append, sendNow) => actions.add(target, text, current, append, sendNow)} />
}

/** 共用回车、输入法、替换确认和定位。轨道先显示工具，主动展开后才接管焦点。 */
export function AnnotationEditor({ anchor, stage, label, hasTarget, canAppend, add, timeline, quickEdit, hidden, compact, time, disabled, tools, children, close, collapse, expanded }: EditorProps) {
  const ref = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [ime] = useState(() => createImeTracker())
  const items = useContext(AnnotationItemsContext)
  const picking = items?.picking
  const [text, setText] = useState(picking?.instruction ?? '')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [replace, setReplace] = useState(false)
  const [position, setPosition] = useState<ReturnType<typeof placeAnnotationBar>>()
  const current = useRef(false)
  useLayoutEffect(() => {
    current.current = true
    return () => { current.current = false }
  }, [])
  const collapsed = Boolean(compact)
  useLayoutEffect(() => { if (!quickEdit) input.current?.focus({ preventScroll: true }) }, [collapsed, quickEdit])
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const place = () => {
      const next = placeAnnotationBar(anchor, { width: node.offsetWidth, height: node.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }, stage ?? undefined)
      setPosition(old => old?.left === next.left && old.top === next.top && old.side === next.side ? old : next)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(node)
    window.addEventListener('resize', place)
    return () => { observer.disconnect(); window.removeEventListener('resize', place) }
  }, [anchor, stage, collapsed])

  const allowAppend = canAppend && Boolean(text.trim())
  const direct = Boolean(text.trim() && !picking && !hasTarget)
  const confirm = async (append = false, sendNow = false) => {
    if (disabled || pending || !current.current) return
    if (!picking && hasTarget && !replace) { setReplace(true); return }
    setPending(true)
    setError('')
    try {
      const ok = await add(text.trim(), () => current.current, append, direct && sendNow)
      if (!current.current) return
      if (ok) close()
      else setError(timeline ? '未能引用当前选区，请重新选择。' : '未能引用当前画面，请检查预览后重试。')
    } catch (e) {
      if (current.current) setError(e instanceof Error ? e.message : '批注未能加入输入框，请重试。')
    } finally {
      if (current.current) setPending(false)
    }
  }
  const action = picking ? `更新第${picking.index + 1}条批注` : replace ? '确认替换引用' : direct ? '直接发送' : text.trim() ? '加入待发' : '仅引用到输入框'
  const cancelLabel = timeline ? '关闭批注' : '取消选中'
  const dismiss = () => {
    if (picking) items.cancel()
    close()
  }
  // 未展开的时间线操作在选区名称旁渲染，不覆盖其他可点击的轨道。
  if (compact) return compact
  return createPortal(
    <div ref={ref} className="lve wb-annotation" role="dialog" aria-label={timeline ? '时间线批注' : '画面批注'}
      data-timeline={timeline || undefined}
      data-up={position?.side === 'above' || undefined} data-stale={disabled || undefined}
      style={{ visibility: hidden ? 'hidden' : undefined, left: position?.left ?? -9999, top: position?.top ?? -9999 }}
      onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        if (picking) dismiss()
        else if (replace) setReplace(false)
        else if (expanded) { collapse(); if (!timeline) input.current?.focus() }
        else close()
      }}>
      <div className="wb-annotation-card">
        <div className="lve-bar" role="toolbar" aria-label={label + ' 的编辑工具'}>
          {tools}
          <span className="wb-annotation-time num">{time}</span>
          <HintTooltip label={cancelLabel} side="top" kbd={timeline ? undefined : 'Esc'}>
            <Button type="button" variant="ghost" size="icon-xs" className="lve-btn lve-x" aria-label={cancelLabel} onClick={dismiss}>
              <UiIcon icon={SemIcons.close} size="xs" />
            </Button>
          </HintTooltip>
        </div>
        <div className="wb-annotation-input">
          <span className="wb-annotation-mode"><UiIcon icon={SemIcons.aiSpark} size="sm" />AI 改稿</span>
          <textarea ref={input} rows={1} aria-label="修改要求" placeholder="写下修改要求…" value={text}
            onCompositionStart={ime.start} onCompositionEnd={ime.end}
            readOnly={pending} onChange={e => { setText(e.target.value); setError('') }}
            onKeyDown={e => {
              if (ime.isSubmitEnter(e.nativeEvent)) {
                e.preventDefault()
                e.stopPropagation()
                if (!e.repeat && !replace) void confirm(false, true)
              }
            }} />
          {direct && <Button type="button" variant="ghost" size="xs" disabled={disabled || pending}
            onClick={() => void confirm()}>加入待发</Button>}
          <HintTooltip label={action} side="top" kbd="Enter">
            <Button type="button" variant="default" size="xs" className="wb-annotation-add"
              aria-label={action} disabled={disabled || pending} onClick={() => void confirm(false, true)}>
              {direct && !pending && action}
              <UiIcon icon={pending ? SemIcons.loading : SemIcons.returnKey} size="sm" className={pending ? 'lve-spin' : undefined} />
            </Button>
          </HintTooltip>
        </div>
        {picking && <div className="wb-annotation-replace" role="status">
          <span>重选第 {picking.index + 1} 条批注</span>
          <Button type="button" variant="ghost" size="xs" onClick={dismiss}>取消重选</Button>
        </div>}
        {replace && <div className="wb-annotation-replace" role="status">
          <span>{allowAppend ? '已有批注，如何加入？' : '已有修改目标，替换引用并保留原文？'}</span>
          <Button type="button" variant="ghost" size="xs" onClick={() => setReplace(false)}>取消</Button>
          {allowAppend && <Button type="button" variant="ghost" size="xs" disabled={pending || disabled} onClick={() => void confirm(true)}>追加</Button>}
          <Button type="button" size="xs" disabled={pending || disabled} onClick={() => void confirm()}>替换</Button>
        </div>}
        {error && <div className="wb-annotation-error" role="alert">{error}</div>}
      </div>
      {children}
    </div>, document.getElementById('pane-flow') ?? document.body)
}
