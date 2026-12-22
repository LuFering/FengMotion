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
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { MEDIA_LABEL, type MyAsset } from '@/features/assets/model/myAssets'
import { formatBytes, formatDur, assetThumbUrl, pendingLibraryAssets } from '@/features/assets/services/assetApiService'
import {
  PURPOSE_HINT, PURPOSE_LABEL, isAssetDrag, readAssetDragData,
  usePendingAssets, type AssetPurpose, type PendingAsset,
} from '@/features/assets/hooks/usePendingAssets'
import type { DeliverableAsset } from '@/features/assets/hooks/usePendingAssets'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Checkbox } from '@/shared/ui/checkbox'
import { assetUseBlock } from '@/features/assets/model/assetDisplay'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { ErrorState } from '@/shared/components/fm/ErrorState'

/**
 * 待发送条目 → 投递条目。
 *
 * 三种来源的字段差异很大，必须分开构造：
 *   - 素材：有 assetId 与媒体类型；
 *   - 参考片段：没有文件，但带视频、时间范围与想借鉴的内容；
 *   - 特效：没有文件，但带技法 ID 与版本。
 */
export function toDeliverable(r: Resolved): DeliverableAsset {
  if (r.kind === 'ref' && r.ref) {
    return {
      assetId: r.assetId,
      name: r.ref.title,
      kind: 'video',
      purpose: r.purpose,
      note: r.note,
      source: 'ref',
      refVideoId: r.ref.videoId,
      refStart: r.ref.start,
      refEnd: r.ref.end,
      refWants: r.ref.brief,
    }
  }
  if (r.kind === 'fx' && r.fx) {
    return {
      assetId: r.assetId,
      name: r.fx.name,
      kind: 'technique',
      purpose: r.purpose,
      note: r.note,
      source: 'fx',
      fxId: r.fx.fxId,
      // PendingFxCard 目前没有 version 字段（契约有，前端未带），
      // 不编一个版本号出来 —— 留空表示「版本未记录」。
      fxVersion: undefined,
    }
  }
  // 素材：此时 r.asset 一定存在（不可用项在选择前已过滤）。
  return {
    assetId: r.assetId,
    name: r.asset?.name ?? r.assetId,
    kind: r.asset?.mediaType === 'image' ? 'image'
      : r.asset?.mediaType === 'video' ? 'video' : 'file',
    purpose: r.purpose,
    note: r.note,
    source: 'asset',
  }
}

const MEDIA_ICON = { image: SemIcons.image, video: SemIcons.film, audio: SemIcons.audio, font: SemIcons.text, doc: SemIcons.file }
const PURPOSES: AssetPurpose[] = ['unspecified', 'visual', 'reference', 'audio', 'information']

/** 抽屉里一条素材需要的展示信息：从素材服务按 ID 重新解析，
 *  不缓存 blob: URL（刷新后失效），只在本次会话里留着给缩略图用。 */
export interface Resolved extends PendingAsset {
  asset: MyAsset | null
  thumb: string | null
  missing: boolean
  blocked?: string | null
}

/** 拖拽时的「接近判定」半径（px）。
 *  取 150：素材卡在左栏，购物车也在左侧，用户拖到附近就该有反应；
 *  太小要靠得很准才有反馈，太大又会在还没打算放的时候就亮起来。 */
const NEAR_RADIUS = 150
const PENDING_ITEM_DRAG = 'application/x-fm-pending-item'

/** 秒 → "00:12 – 00:19"；参考片段靠它表达"带过去的是哪一段" */
export function fmtRange(startSec: number, endSec: number): string {
  const f = (t: number) => {
    const ms = Math.round(t * 1000)
    const minutes = Math.floor(ms / 60000)
    const seconds = Math.floor(ms % 60000 / 1000)
    const fraction = String(ms % 1000).padStart(3, '0').replace(/0+$/, '')
    return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0') + (fraction ? '.' + fraction : '')
  }
  return `${f(startSec)} – ${f(endSec)}`
}

/** 最近一次触发待发送抽屉的按钮；关闭时若仍在 DOM 中则把焦点还回去。 */
let lastPendingTrigger: HTMLElement | null = null
function rememberPendingTrigger(element: HTMLElement | null) {
  if (element) { lastPendingTrigger = element; return }
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) lastPendingTrigger = document.activeElement
}

/** 抽屉关闭时归还焦点：目标已断开或位于 inert 区域时不抢焦点。 */
export function restorePendingFocus(target: HTMLElement | null): boolean {
  if (!target || !target.isConnected) return false
  if (typeof target.closest === 'function' && target.closest('[inert]')) return false
  target.focus()
  return true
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

/** 仅投递到会话草稿时有附件上限。工作台直接引用不计入上传附件。 */
export interface PendingCapacity {
  limit: number
  existing: (string | undefined)[]
}

export function pendingBatch(resolved: Resolved[], selected: Set<string> | null, capacity?: PendingCapacity) {
  const available = resolved.filter((entry) => !entry.missing && !entry.blocked)
  const chosen = selected ? available.filter((item) => selected.has(item.assetId)) : available
  if (!capacity) return { available, chosen, fitting: available, overLimit: false }
  const seen = new Set(capacity.existing)
  const free = Math.max(0, capacity.limit - capacity.existing.length)
  const newCount = chosen.filter((entry) => !seen.has(entry.assetId)).length
  let remaining = free
  const fitting = available.filter((entry) => {
    if (seen.has(entry.assetId)) return true
    if (!remaining) return false
    remaining--
    return true
  })
  return { available, chosen, fitting, overLimit: newCount > free }
}

function PendingThumb({ entry }: { entry: Resolved }) {
  const [broken, setBroken] = useState<string | null>(null)
  if (entry.thumb && broken !== entry.thumb) {
    return <img src={entry.thumb} alt="" draggable={false} onError={() => setBroken(entry.thumb)} />
  }
  const icon = entry.asset ? MEDIA_ICON[entry.asset.mediaType] : entry.kind === 'fx' ? SemIcons.fx
    : entry.kind === 'ref' ? SemIcons.film : SemIcons.warning
  return <UiIcon icon={icon} size="md" />
}

export function PendingAssetsDrawer({
  open, onClose, onSend, targetLabel, capacity, onChooseProject,
}: {
  open: boolean
  onClose: () => void
  targetLabel?: string
  capacity?: PendingCapacity
  onChooseProject?: () => void
  /** 交给对话输入框；返回 true 表示已放入，可以据此清理本次发送项 */
  onSend: (list: DeliverableAsset[]) => boolean
}) {
  const { items, removeMany, restore, patch, saveFailed, retrySave } = usePendingAssets()

  /* 移除 / 清空都可撤销：误点后不用再回各库重新找（打磨方案 §3.11）。
     发送后的清理不走这里 —— 那是成功，不是误操作。 */
  const [undo, setUndo] = useState<{ text: string; entries: { item: PendingAsset; index: number }[] } | null>(null)
  const undoButton = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const removeWithUndo = (ids: string[], text: string) => {
    const drop = new Set(ids)
    const entries = items.map((item, index) => ({ item, index })).filter((e) => drop.has(e.item.assetId))
    if (entries.length === 0) return
    removeMany(ids)
    setUndo({ text, entries })
    window.requestAnimationFrame(() => undoButton.current?.focus({ preventScroll: true }))
  }
  // 只复用本次打开已核对过的 ID（含服务确认缺失的条目），避免移除和撤销时闪回骨架屏。
  const [library, setLibrary] = useState<{ ids: Set<string>; assets: MyAsset[] } | null>(null)
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [sending, setSending] = useState(false)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const ids = items.filter(item => !item.kind || item.kind === 'asset').map(item => item.assetId)
  const libraryKey = ids.length && !ids.every(id => library?.ids.has(id)) ? JSON.stringify(ids.sort()) : null
  const loadError = libraryKey !== null && failedKey === libraryKey
  const loading = libraryKey !== null && !loadError
  const returnFocus = useRef<HTMLElement | null>(null)
  const delivered = useRef(false)
  const wasOpen = useRef(false)

  /* 在 Radix 把焦点移进弹层之前记下触发按钮；effect 里再读 activeElement 已经晚了 */
  if (open && !wasOpen.current && typeof document !== 'undefined') {
    const active = document.activeElement
    returnFocus.current = active instanceof HTMLElement && !active.closest('.fmp') ? active : lastPendingTrigger
  }
  wasOpen.current = open
  useEffect(() => {
    if (!open) return
    delivered.current = false
    setSelection(null)
    setUndo(null)
  }, [open])
  useEffect(() => {
    if (!open) {
      setLibrary(null)
      setFailedKey(null)
      return
    }
    if (!libraryKey || loadError) return
    const controller = new AbortController()
    const { signal } = controller
    const requested: string[] = JSON.parse(libraryKey)
    void pendingLibraryAssets(requested, signal).then(assets => {
      if (!signal.aborted) setLibrary({ ids: new Set(requested), assets })
    }).catch(() => {
      if (!signal.aborted) setFailedKey(libraryKey)
    })
    return () => controller.abort()
  }, [open, libraryKey, loadError])

  const resolved = useMemo<Resolved[]>(() => {
    const byId = new Map(library?.assets.map((a) => [a.id, a]))
    return items.map((p) => {
      /* 参考片段不在素材库里，不能按"素材缺失"处理 ——
         它的缩略图、标题、参数都随条目自带。 */
      if (p.kind === 'ref' && p.ref) {
        return { ...p, asset: null, thumb: p.ref.poster ?? null, missing: false }
      }
      if (p.kind === 'fx' && p.fx) {
        return { ...p, asset: null, thumb: p.fx.poster ?? null, missing: false }
      }
      const asset = byId.get(p.assetId) ?? null
      return { ...p, asset, thumb: asset?.thumbnailPath ? assetThumbUrl(p.assetId) : null,
        missing: !asset, blocked: asset ? assetUseBlock(asset) : null }
    })
  }, [items, library])

  const { available, chosen, fitting, overLimit } = useMemo(() => pendingBatch(resolved, selection, capacity), [resolved, selection, capacity])
  const unavailable = resolved.length - available.length
  const choose = (entries: Resolved[]) => setSelection(new Set(entries.map((item) => item.assetId)))

  useEffect(() => {
    if (!open || loading || loadError) return
    const overComposer = (event: DragEvent) => Array.from(document.querySelectorAll('.cv3-compose, .fw-compose')).some(element => {
      const box = element.getBoundingClientRect()
      return box.width > 0 && box.height > 0 && event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
    })
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes(PENDING_ITEM_DRAG) || !overComposer(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
    const drop = (event: DragEvent) => {
      const id = event.dataTransfer?.getData(PENDING_ITEM_DRAG)
      const item = id && available.find(entry => entry.assetId === id)
      if (!item || !overComposer(event)) return
      event.preventDefault()
      if (onSend([toDeliverable(item)])) { delivered.current = true; removeMany([item.assetId]); onClose() }
    }
    window.addEventListener('dragover', over, true)
    window.addEventListener('drop', drop, true)
    return () => { window.removeEventListener('dragover', over, true); window.removeEventListener('drop', drop, true) }
  }, [open, loading, loadError, available, onSend, removeMany, onClose])

  if (!open) return null

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="fmp" showCloseButton={false} aria-label="待发送素材" aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const target = returnFocus.current
          returnFocus.current = null
          if (delivered.current) return
          restorePendingFocus(target)
        }}>
        <header className="fmp-head">
          <div>
            <DialogTitle>待发送 <span className="num fmp-total">{items.length}</span></DialogTitle>
            <p className="fmp-target" title={targetLabel}>{targetLabel ? '添加到「' + targetLabel + '」的输入框' : onChooseProject ? '打开项目后添加到对话，清单会保留' : '添加到输入框后，可继续编辑再发送'}</p>
          </div>
          <Button variant="ghost" type="button" className="fmp-x" aria-label="关闭" onClick={onClose}><UiIcon icon={SemIcons.close} size="md" /></Button>
        </header>
        {undo && <div className="fmp-undo">
          <span role="status" title={undo.text}>{undo.text}</span>
          <Button variant="ghost" type="button" size="sm" ref={undoButton} onClick={() => {
            restore(undo.entries)
            const index = undo.entries[0].index
            setUndo(null)
            window.requestAnimationFrame(() => listRef.current?.children[index]?.querySelector<HTMLButtonElement>('.fmp-rm')?.focus())
          }}>撤销</Button>
        </div>}
        {saveFailed && <NoticeBanner className="fmp-save-warning" tone="warn" title="待发送素材尚未保存"
          body="更改仅保留在当前页面。" action={{ label: '重试保存', onClick: retrySave }} />}

        {loading && items.length > 0 ? <LoadingState variant="list-row" rows={3} label="正在读取待发送素材" />
          : loadError ? <ErrorState title="暂时读不到待发送素材" body="清单已保留，恢复连接后重新读取。" onRetry={() => setFailedKey(null)} />
          : resolved.length === 0 ? (
          <div className="fmp-empty">
            <UiIcon icon={SemIcons.package} size="xl" />
            <b>还没有待发送的素材</b>
            <p>在素材、参考片或特效卡片上点 ＋，或拖到左侧「待发送」。</p>
          </div>
        ) : (
          <>
          <div className="fmp-selection">
            <span role="status" className="num">已选 {chosen.length} 项{unavailable > 0 && ' · ' + unavailable + ' 项不可用'}</span>
            {fitting.length > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => {
              if (chosen.length && !overLimit) choose([])
              else choose(fitting)
            }}>{chosen.length && !overLimit ? '取消选择' : available.length > fitting.length ? '选择可添加的 ' + fitting.length + ' 项' : '全选'}</Button>}
          </div>
          <ul ref={listRef} className="fmp-list" aria-label="待发送清单">
            {resolved.map((r) => (
              <li key={r.assetId} className="fmp-item" data-missing={r.missing || !!r.blocked || undefined}
                  data-kind={r.kind === 'ref' ? 'ref' : r.kind === 'fx' ? 'fx' : undefined}>
                <Checkbox className="fmp-check" disabled={r.missing || !!r.blocked}
                          aria-label={'选择 ' + (r.ref?.title ?? r.fx?.name ?? r.asset?.name ?? r.assetId)}
                          checked={chosen.includes(r)} onCheckedChange={(checked) => {
                            choose(checked ? [...chosen, r] : chosen.filter((item) => item !== r))
                          }} />
                <span className="fmp-thumb" draggable={!r.missing && !r.blocked}
                      title={r.missing || r.blocked ? undefined : '拖到对话输入框'}
                      onDragStart={(e) => {
                        if (r.missing || r.blocked) { e.preventDefault(); return }
                        e.dataTransfer.setData(PENDING_ITEM_DRAG, r.assetId)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}>
                  <PendingThumb entry={r} />
                </span>

                {/* 参考片段：标题 + 时间段 + 可借鉴参数。
                    参数必须在这里露出来 —— 用户要能确认"带过去的是这些"，
                    而不是一条只写着片名的黑盒。 */}
                {r.kind === 'ref' && r.ref ? (
                  <div className="fmp-main">
                    <b title={r.ref.title}>{r.ref.title}</b>
                    <span className="fmp-meta num">
                      {fmtRange(r.ref.start, r.ref.end)}
                    </span>
                    <div className="fmp-refparams">
                      {([
                        ['运镜', r.ref.params.cameraMove],
                        ['节奏', r.ref.params.rhythm],
                        ['光线', r.ref.params.lighting],
                        ['构图', r.ref.params.composition],
                        ['转场', r.ref.params.transition],
                      ] as const).filter(([, v]) => v).map(([k, v]) => (
                        <span key={k} className="fmp-refparam"><i>{k}</i>{v}</span>
                      ))}
                    </div>
                  </div>
                ) : r.kind === 'fx' && r.fx ? (
                  <div className="fmp-main">
                    <b title={r.fx.name}>{r.fx.name}</b>
                    <span className="fmp-meta">{r.fx.intent}</span>
                    <div className="fmp-refparams">
                      <span className="fmp-refparam"><i>分类</i>{r.fx.categoryLabel}</span>
                      <span className="fmp-refparam"><i>实现</i>{r.fx.execLabel}</span>
                      <span className="fmp-refparam"><i>复杂度</i>{r.fx.complexity}/5</span>
                    </div>
                  </div>
                ) : (
                <div className="fmp-main">
                  <b title={r.asset?.name}>{r.asset?.name ?? '素材已移除'}</b>
                  <span className="fmp-meta">
                    {r.missing
                      ? '素材库中已找不到此项'
                      : r.blocked ? r.blocked + '，暂不可添加'
                      : <>
                          {MEDIA_LABEL[r.asset!.mediaType]}
                          {r.asset!.duration ? ` · ${formatDur(r.asset!.duration)}` : ''}
                          {r.asset!.width && r.asset!.height ? ` · ${r.asset!.width}×${r.asset!.height}` : ''}
                          {` · ${formatBytes(r.asset!.sizeBytes)}`}
                        </>}
                  </span>

                  {!r.missing && !r.blocked && (
                    <>
                      <div className="fmp-ctl">
                        <MenuSelect
                          label=""
                          className="fmp-purpose"
                          ariaLabel={`${r.asset!.name} 的用途`}
                          value={r.purpose}
                          options={PURPOSES.map((p) => ({ value: p, label: PURPOSE_LABEL[p] }))}
                          onChange={(v) => patch(r.assetId, { purpose: v as AssetPurpose })}
                        />
                        <span className="fmp-purpose-hint">{PURPOSE_HINT[r.purpose]}</span>
                      </div>
                      <input className="fmp-note" type="text" value={r.note ?? ''}
                             placeholder="添加说明，例如「仅参考配色」"
                             aria-label={`${r.asset!.name} 的说明`}
                             onChange={(e) => patch(r.assetId, { note: e.target.value || undefined })} />
                    </>
                  )}
                </div>
                )}

                <Button variant="ghost" type="button" className="fmp-rm" aria-label={`从待发送移除 ${r.ref?.title ?? r.fx?.name ?? r.asset?.name ?? r.assetId}`}
                        onClick={() => removeWithUndo([r.assetId], `已移除「${r.ref?.title ?? r.fx?.name ?? r.asset?.name ?? '素材'}」`)}><UiIcon icon={SemIcons.close} size="sm" /></Button>
              </li>
            ))}
          </ul>
          </>
        )}

        {/* 空清单不放两个必然禁用的按钮；说明只留底栏这一处 */}
        {!loading && !loadError && resolved.length > 0 && <footer className="fmp-foot">
          <Button variant="ghost" type="button" className="fmp-clear"
                  onClick={() => removeWithUndo(items.map((x) => x.assetId), `已清空待发送（${items.length} 项）`)}>
            <UiIcon icon={SemIcons.trash} size="sm" /> 清空
          </Button>
          <span className="fmp-foot-note" role="status" data-warn={overLimit || undefined}>
            {overLimit && capacity ? '草稿已有 ' + capacity.existing.length + ' 个附件，最多容纳 ' + capacity.limit + ' 个' : onChooseProject ? '清空不会删除原文件' : chosen.length ? '未选的内容会留在清单中' : available.length ? '请选择要添加的内容' : '暂无可添加的内容'}
          </span>
          {onChooseProject ? (
            <Button type="button" className="fmp-send" onClick={onChooseProject}>打开我的创作</Button>
          ) : <Button variant="ghost" type="button" className="fmp-send" disabled={!chosen.length || overLimit || sending}
                  onClick={() => {
                    setSending(true)
                    /* 只有真的放进了输入框才清理清单；放不进去（没有当前对话）就原样留着 */
                    /* 三种资源分别构造。
                       原实现读 `r.asset!.name`，而参考片与特效的 asset 恒为 null ——
                       点「添加到对话」时必然抛错，等于这两个库的东西送不进创作。 */
                    const ok = onSend(chosen.map(toDeliverable))
                    delivered.current = ok
                    if (ok) removeMany(chosen.map((r) => r.assetId))
                    setSending(false)
                    if (ok) onClose()
                  }}>
            <UiIcon icon={SemIcons.send} size="sm" /> 添加到对话{chosen.length > 0 && !overLimit && <span className="num">{chosen.length}</span>}
          </Button>}
        </footer>}
      </DialogContent>
    </Dialog>
  )
}
