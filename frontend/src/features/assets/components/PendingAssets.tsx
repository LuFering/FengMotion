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
import { fmtRange, pendingBatch, toDeliverable, restorePendingFocus, type Resolved, type PendingDestination } from '../model/pendingDelivery'
export type { PendingCapacity, PendingDestination, Resolved } from '../model/pendingDelivery'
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

const MEDIA_ICON = { image: SemIcons.image, video: SemIcons.film, audio: SemIcons.audio, font: SemIcons.text, doc: SemIcons.file }
const PURPOSES: AssetPurpose[] = ['unspecified', 'visual', 'reference', 'audio', 'information']

/** 拖拽时的「接近判定」半径（px）。
 *  取 150：素材卡在左栏，购物车也在左侧，用户拖到附近就该有反应；
 *  太小要靠得很准才有反馈，太大又会在还没打算放的时候就亮起来。 */
const NEAR_RADIUS = 150
const PENDING_ITEM_DRAG = 'application/x-fm-pending-item'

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

function PendingThumb({ entry }: { entry: Resolved }) {
  const [broken, setBroken] = useState<string | null>(null)
  if (entry.thumb && broken !== entry.thumb) {
    return <img src={entry.thumb} alt="" draggable={false} onError={() => setBroken(entry.thumb)} />
  }
  const icon = entry.asset ? MEDIA_ICON[entry.asset.mediaType] : entry.kind === 'fx' ? SemIcons.fx
    : entry.kind === 'ref' ? SemIcons.film : SemIcons.warning
  return <UiIcon icon={icon} size="md" />
}

interface DrawerProps {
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
        <PendingList {...props} onSend={list => {
          const ok = props.onSend(list)
          delivered.current = ok
          return ok
        }} />
      </DialogContent>
    </Dialog>
  )
}

function PendingTarget({ destination, free }: { destination?: PendingDestination; free: number | null }) {
  if (!destination) return (
    <div className="fmp-target fmp-no-target">
      <UiIcon icon={SemIcons.folder} size="md" />
      <div><b>先选择一个项目</b><p>打开工作台后，可从「待发送」继续添加。</p></div>
    </div>
  )
  const { project, session, draft } = destination
  return (
    <div className="fmp-target">
      <dl>
        <dt><UiIcon icon={SemIcons.folder} size="sm" />项目</dt>
        <dd>{project}</dd>
        <dt><UiIcon icon={SemIcons.chat} size="sm" />会话</dt>
        <dd>{session || '当前工作台'}</dd>
      </dl>
      {draft && free !== null && (
        <div className="fmp-capacity num">
          <span>草稿附件 <b>{draft.existing.length} / {draft.limit}</b></span>
          <span className="fmp-slots" aria-hidden="true">
            {Array.from({ length: draft.limit }, (_, i) => <i key={i} data-used={i < draft.existing.length || undefined} />)}
          </span>
          <span>{free ? '还可添加 ' + free + ' 项' : '附件已满'}</span>
        </div>
      )}
    </div>
  )
}

function PendingList({ open, onClose, onSend, destination, onChooseProject }: DrawerProps) {
  const capacity = destination?.draft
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
  useEffect(() => {
    if (!open || !libraryKey || loadError) return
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

  const { available, chosen, fitting, overLimit, free, newCount } = useMemo(() => pendingBatch(resolved, selection, capacity), [resolved, selection, capacity])
  const unavailable = resolved.length - available.length
  const duplicates = chosen.length - newCount
  const canDrag = !!destination && !capacity
  const full = free === 0 && (newCount > 0 || !chosen.length)
  const clearSelection = chosen.length > 0 && !overLimit
  const selectionLabel = clearSelection ? '取消选择' : free === 0 ? '只选草稿已有项'
    : available.length > fitting.length ? '选择可添加的 ' + fitting.length + ' 项' : '全选'
  const note = onChooseProject ? '清单会保留，原文件不受影响'
    : full ? '先移除草稿中的附件，清单会保留'
    : overLimit && free !== null ? '请少选 ' + (newCount - free) + ' 项，未选的会留在清单中'
    : !chosen.length ? available.length ? '请选择要添加的内容' : '暂无可添加的内容'
    : !newCount ? '所选项已在草稿中，确认后移出清单'
    : duplicates ? duplicates + ' 项已在草稿中，仅添加 ' + newCount + ' 项'
    : chosen.length < available.length ? '未选的会留在清单中，不会自动发送'
    : '添加后可继续编辑，不会自动发送'
  const choose = (entries: Resolved[]) => setSelection(new Set(entries.map((item) => item.assetId)))

  useEffect(() => {
    if (!open || loading || loadError || !canDrag) return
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
      if (onSend([toDeliverable(item)])) { removeMany([item.assetId]); onClose() }
    }
    window.addEventListener('dragover', over, true)
    window.addEventListener('drop', drop, true)
    return () => { window.removeEventListener('dragover', over, true); window.removeEventListener('drop', drop, true) }
  }, [open, loading, loadError, canDrag, available, onSend, removeMany, onClose])

  return (
    <>
        <header className="fmp-head">
          <DialogTitle>待发送 <span className="num fmp-total">{items.length}</span></DialogTitle>
          <Button variant="ghost" type="button" className="fmp-x" aria-label="关闭" onClick={onClose}><UiIcon icon={SemIcons.close} size="md" /></Button>
        </header>
        {items.length > 0 && !loading && !loadError && <PendingTarget destination={destination} free={free} />}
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
          {destination && <div className="fmp-selection">
            <span role="status" className="num">已选 {chosen.length} 项{unavailable > 0 && ' · ' + unavailable + ' 项不可用'}</span>
            {fitting.length > 0 && <Button type="button" variant="ghost" size="sm"
              onClick={() => choose(clearSelection ? [] : fitting)}>{selectionLabel}</Button>}
          </div>}
          <ul ref={listRef} className="fmp-list" data-choosing={!destination || undefined} aria-label="待发送清单">
            {resolved.map((r) => (
              <li key={r.assetId} className="fmp-item" data-missing={r.missing || !!r.blocked || undefined}
                  data-kind={r.kind === 'ref' ? 'ref' : r.kind === 'fx' ? 'fx' : undefined}>
                {destination && <Checkbox className="fmp-check" disabled={r.missing || !!r.blocked}
                          aria-label={'选择 ' + (r.ref?.title ?? r.fx?.name ?? r.asset?.name ?? r.assetId)}
                          checked={chosen.includes(r)} onCheckedChange={(checked) => {
                            choose(checked ? [...chosen, r] : chosen.filter((item) => item !== r))
                          }} />}
                <span className="fmp-thumb" draggable={canDrag && !r.missing && !r.blocked}
                      title={!canDrag || r.missing || r.blocked ? undefined : '拖到对话输入框'}
                      onDragStart={(e) => {
                        if (!canDrag || r.missing || r.blocked) { e.preventDefault(); return }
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

                  {!r.missing && !r.blocked && !capacity?.existing.includes(r.assetId) && (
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

                {capacity?.existing.includes(r.assetId) && !r.missing && !r.blocked && (
                  <span className="fmp-existing"><UiIcon icon={SemIcons.check} size="xs" />已在草稿中，沿用原设置</span>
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
            {note}
          </span>
          {onChooseProject ? (
            <Button type="button" className="fmp-send" onClick={onChooseProject}>打开我的创作<UiIcon icon={SemIcons.forward} size="sm" /></Button>
          ) : full && capacity ? (
            <Button type="button" className="fmp-send" onClick={() => { onClose(); capacity.onOpen() }}>
              查看草稿<UiIcon icon={SemIcons.forward} size="sm" />
            </Button>
          ) : <Button type="button" className="fmp-send" disabled={!chosen.length || overLimit || sending}
                  onClick={() => {
                    setSending(true)
                    // 成功后只移出本次确认的条目，未选项和失败时的原清单都保留。
                    const ok = onSend(chosen.map(toDeliverable))
                    if (ok) removeMany(chosen.map((r) => r.assetId))
                    setSending(false)
                    if (ok) onClose()
                  }}>
            {chosen.length > 0 && !newCount ? '确认并查看草稿' : <>
              <UiIcon icon={SemIcons.attach} size="sm" />添加到输入框
              {newCount > 0 && !overLimit && <span className="num">{newCount}</span>}
            </>}
          </Button>}
        </footer>}
    </>
  )
}
