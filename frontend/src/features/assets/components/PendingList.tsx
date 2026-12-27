import { fmtRange, pendingBatch, toDeliverable, type Resolved, type PendingDestination } from '../model/pendingDelivery'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useMemo, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { MEDIA_LABEL, type MyAsset } from '@/features/assets/model/myAssets'
import { formatBytes, formatDur, assetThumbUrl, pendingLibraryAssets } from '@/features/assets/services/assetApiService'
import {
  PURPOSE_HINT, PURPOSE_LABEL,
  usePendingAssets, type AssetPurpose, type PendingAsset,
} from '@/features/assets/hooks/usePendingAssets'
import type { DrawerProps } from './PendingAssets'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { assetUseBlock } from '@/features/assets/model/assetDisplay'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { ErrorState } from '@/shared/components/fm/ErrorState'

const MEDIA_ICON = { image: SemIcons.image, video: SemIcons.film, audio: SemIcons.audio, font: SemIcons.text, doc: SemIcons.file }
const PURPOSES: AssetPurpose[] = ['unspecified', 'visual', 'reference', 'audio', 'information']

const PENDING_ITEM_DRAG = 'application/x-fm-pending-item'

function PendingThumb({ entry }: { entry: Resolved }) {
  const [broken, setBroken] = useState<string | null>(null)
  if (entry.thumb && broken !== entry.thumb) {
    return <img src={entry.thumb} alt="" draggable={false} onError={() => setBroken(entry.thumb)} />
  }
  const icon = entry.asset ? MEDIA_ICON[entry.asset.mediaType] : entry.kind === 'fx' ? SemIcons.fx
    : entry.kind === 'ref' ? SemIcons.film : SemIcons.warning
  return <UiIcon icon={icon} size="md" />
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

export function PendingList({ open, onClose, onSend, destination, onChooseProject }: DrawerProps) {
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
