/**
 * 「待发送」入口 + 抽屉 —— 导航栏常驻，收纳准备交给 Agent 的素材。
 *
 * 为什么不是购物车：交互（攒、角标、拖进去）用购物车隐喻，但文字必须说清它
 * 还没发出去。用户点开抽屉时看到的是一份**待确认的清单**，不是"已下单"。
 *
 * 拖放要点：只有应用内拖素材（自定义 MIME）才算数。从系统拖文件进来会触发
 * 素材库的导入监听，这里如果也接受，同一个动作会既导入又加入待发送 —— 所以
 * isAssetDrag() 只认 PENDING_DRAG_TYPE，其余一律不接管、不 preventDefault。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { isAssetDrag, readAssetDragData, usePendingAssets, type DeliverableAsset } from '../hooks/usePendingAssets'
import { restorePendingFocus, type PendingDestination } from '../model/pendingDelivery'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { lazyView } from '@/shared/components/lazyView'
import { LoadingState } from '@/shared/components/fm/LoadingState'
export type { PendingCapacity, PendingDestination, Resolved } from '../model/pendingDelivery'

// 抽屉和焦点管理随外壳就绪，只有打开后才加载清单、素材查询和编辑控件。
const PendingList = lazyView('待发送清单', async () => (await import('./PendingList')).PendingList,
  <LoadingState variant="list-row" rows={3} label="正在打开待发送清单" />)

/** 拖拽时的「接近判定」半径（px）。
 *  取 150：素材卡在左栏，购物车也在左侧，用户拖到附近就该有反应；
 *  太小要靠得很准才有反馈，太大又会在还没打算放的时候就亮起来。 */
const NEAR_RADIUS = 150

/** 最近一次触发待发送抽屉的按钮；关闭时若仍在 DOM 中则把焦点还回去。 */
let lastPendingTrigger: HTMLElement | null = null
function rememberPendingTrigger(element: HTMLElement | null) {
  if (element) { lastPendingTrigger = element; return }
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) lastPendingTrigger = document.activeElement
}

export function PendingAssetsButton({
  onOpen, onAdd, toast, collapsed = false,
}: {
  onOpen: () => void
  onAdd: (ids: string[]) => number
  toast: (text: string) => void
  collapsed?: boolean
}) {
  const { items } = usePendingAssets()
  const ref = useRef<HTMLButtonElement | null>(null)
  /* near = 拖拽物离购物车够近（放大图标 + 起圆环）
     over = 已经压到按钮上（真正可放置） */
  const [near, setNear] = useState(false)
  const [over, setOver] = useState(false)
  /* 气泡用 fixed 定位：侧栏 overflow-x 是 hidden，absolute 探出去会被裁掉，
     用户就看不到「松手放入」这句。坐标在 over 变成 true 时算一次。 */
  const [hintAt, setHintAt] = useState<{ left: number; top: number } | null>(null)
  const depth = useRef(0)

  /* HTML5 拖拽期间 dragover 只在**元素自己**身上触发，指针还在别处时
     拿不到坐标 —— 想「靠近就亮」就必须全局监听。
     用 pointermove 不行（拖拽中它不触发），要监听 dragover/drag 冒泡到 window。 */
  const onWindowDrag = useCallback((e: DragEvent) => {
    const el = ref.current
    if (!el) return
    if (!isAssetDrag(e.dataTransfer)) {
      setNear(false)
      return
    }
    const r = el.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    const dist = Math.hypot(e.clientX - cx, e.clientY - cy)
    setNear(dist < NEAR_RADIUS)
  }, [])

  useEffect(() => {
    const stop = () => { setNear(false); setOver(false) }
    window.addEventListener('dragover', onWindowDrag, true)
    window.addEventListener('drop', stop, true)
    window.addEventListener('dragend', stop, true)
    return () => {
      window.removeEventListener('dragover', onWindowDrag, true)
      window.removeEventListener('drop', stop, true)
      window.removeEventListener('dragend', stop, true)
    }
  }, [onWindowDrag])

  return (
    <HintTooltip enabled={collapsed} label="待发送" meta={items.length > 0 ? items.length : undefined}>
    <Button variant="ghost"
      ref={ref}
      type="button"
      className="hm-pending"
      data-near={near || undefined}
      data-over={over || undefined}
      data-empty={items.length === 0 || undefined}
      aria-label={items.length > 0 ? `待发送，${items.length} 个素材` : '待发送，暂无素材'}
      onClick={() => { rememberPendingTrigger(ref.current); onOpen() }}
      onDragEnter={(e) => {
        if (!isAssetDrag(e.dataTransfer)) return
        e.preventDefault()
        depth.current += 1
        setOver(true)
        const r = ref.current?.getBoundingClientRect()
        if (r) setHintAt({ left: r.right + 10, top: r.top + r.height / 2 })
      }}
      onDragOver={(e) => {
        if (!isAssetDrag(e.dataTransfer)) return
        /* 必须 preventDefault 才允许 drop。只对应用内素材这么做，
           系统文件拖拽走素材库自己的导入监听，这里不抢。 */
        e.preventDefault()
        e.dataTransfer!.dropEffect = 'copy'
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) { setOver(false); setHintAt(null) }
      }}
      onDrop={(e) => {
        if (!isAssetDrag(e.dataTransfer)) return
        e.preventDefault()
        depth.current = 0
        setOver(false)
        setNear(false)
        setHintAt(null)
        const ids = readAssetDragData(e.dataTransfer!)
        if (ids.length === 0) return
        const n = onAdd(ids)
        toast(n > 0 ? `已添加 ${n} 个素材` : '已在待发送中')
      }}
    >
      {/* 等距扩散的圆环：只在「靠近」时出现，三道圈同时放大淡出，
          传达"还差一点就进去了"。aria-hidden —— 纯视觉提示。 */}
      <span className="hm-pending-rings" aria-hidden="true">
        <i /><i /><i />
      </span>
      <span className="hm-pending-ico">
        <UiIcon icon={SemIcons.pendingBox} size="md" strokeWidth={1.5} className="ui-icon" aria-hidden="true" />
      </span>
      <span className="hm-nav-text">待发送</span>
      {items.length > 0 && <span className="hm-pending-badge" aria-hidden="true">{items.length}</span>}
      {over && hintAt && (
        <span className="hm-pending-hint" style={{ left: hintAt.left, top: hintAt.top }}>松手放入</span>
      )}
    </Button>
    </HintTooltip>
  )
}

export interface DrawerProps {
  open: boolean
  onClose: () => void
  destination?: PendingDestination
  onChooseProject?: () => void
  /** 交给对话输入框；返回 true 表示已放入，可以据此清理本次发送项 */
  onSend: (list: DeliverableAsset[]) => boolean
}

/** Radix 在焦点转移前发出 onOpenAutoFocus。每次打开单独挂载清单，退出动效期不重新加载。 */
export function PendingAssetsDrawer(props: DrawerProps) {
  const { open, onClose } = props
  const { items } = usePendingAssets()
  const returnFocus = useRef<HTMLElement | null>(null)
  const delivered = useRef(false)
  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose() }}>
      <DialogContent className="fmp" showCloseButton={false} aria-label="待发送素材" aria-describedby={undefined}
        onOpenAutoFocus={() => {
          delivered.current = false
          const active = document.activeElement
          returnFocus.current = active instanceof HTMLElement && active !== document.body && !active.closest('.fmp') ? active : lastPendingTrigger
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const target = returnFocus.current
          returnFocus.current = null
          if (!delivered.current && !document.querySelector('.fmp[data-state="open"]')) restorePendingFocus(target)
        }}>
        <header className="fmp-head">
          <DialogTitle>待发送 <span className="num fmp-total">{items.length}</span></DialogTitle>
          <Button variant="ghost" type="button" className="fmp-x" aria-label="关闭" onClick={onClose}><UiIcon icon={SemIcons.close} size="md" /></Button>
        </header>
        <PendingList {...props} onSend={list => {
          const ok = props.onSend(list)
          delivered.current = ok
          return ok
        }} />
      </DialogContent>
    </Dialog>
  )
}
