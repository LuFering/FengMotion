import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { TrackCrew } from '@/features/bots/components/TrackCrew'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AnnotationActions } from '../../../model/annotation'
import { AnnotationBar } from '../AnnotationBar'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { layerClipFor, type LivePreview } from '@/features/workbench/hooks/stage/useLivePreview'
import {
  fieldState, hexOf, joinUnit, levelName, pxOf, shortSrc, splitUnit, styleTarget, styleTargetFor, textTarget, toTimecode, type FieldState, type StyleTarget,
} from '@/features/workbench/model/liveEdit'
import { ColorField, ParamRow, ScrubNumber, Segmented, Slider } from '@/features/workbench/components/stage/live-edit/fields'
import '@/features/workbench/styles/workbench/live-edit.css'

export type DrawerId = 'layers' | 'text' | 'type' | 'color' | 'more'

export function LiveEditBar({ live, drawer, setDrawer, annotation, busy }: {
  live: LivePreview
  drawer: DrawerId | null
  setDrawer: (d: DrawerId | null) => void
  annotation: AnnotationActions
  busy: boolean
}) {
  const sel = live.selection
  if (!sel) return null
  const identity = sel.kind === 'element'
    ? [sel.element.chain[0]?.src, sel.element.level, sel.element.frame, sel.anchor]
    : [sel.frame, sel.rect]
  return <Bar key={JSON.stringify([annotation.key, ...identity])} live={live} drawer={drawer}
    setDrawer={setDrawer} annotation={annotation} busy={busy} />
}

function Tip({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tooltip delayDuration={350}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>{text}</TooltipContent>
    </Tooltip>
  )
}

function Bar({ live, drawer, setDrawer, annotation, busy }: Parameters<typeof LiveEditBar>[0]) {
  const sel = live.selection!
  const el = sel.kind === 'element' ? sel.element : null
  const stale = Boolean(sel.stale) || live.commit.pending || live.reloading
  const state = live.worktree
  const disabled = busy || stale || Boolean(state?.operationBusy)
  const previewResetRef = useRef(live.previewReset)
  useEffect(() => {
    previewResetRef.current = live.previewReset
  })
  const prevDrawerRef = useRef<DrawerId | null>(drawer)
  useEffect(() => {
    if (prevDrawerRef.current && prevDrawerRef.current !== drawer) {
      previewResetRef.current()
    }
    prevDrawerRef.current = drawer
  }, [drawer])
  const selectionStale = Boolean(sel.stale)
  useEffect(() => {
    if (selectionStale) previewResetRef.current()
  }, [selectionStale])
  const prevDisabledRef = useRef(disabled)
  useEffect(() => {
    if (disabled && !prevDisabledRef.current) previewResetRef.current()
    prevDisabledRef.current = disabled
  }, [disabled])
  useEffect(() => () => {
    previewResetRef.current()
  }, [])
  const stage = live.frameRect()
  const rect = sel.kind === 'region' ? sel.rect : sel.element.rect
  const frame = sel.kind === 'region' ? sel.frame : sel.element.frame
  const box = sel.kind === 'region' && stage ? {
    left: stage.left + rect.x * stage.width, top: stage.top + rect.y * stage.height,
    width: rect.w * stage.width, height: rect.h * stage.height,
  } : sel.box
  const focusNote = () => {
    live.previewReset()
    setDrawer(null)
    document.querySelector<HTMLTextAreaElement>('.wb-annotation-input textarea')?.focus()
  }
  const toggle = (id: DrawerId) => {
    if (drawer === id) {
      live.previewReset()
      setDrawer(null)
      return
    }
    if (drawer) live.previewReset()
    setDrawer(id)
  }
  const activeHitRegion = el?.level === 0 ? el.hitRegion : undefined
  const textT = el && !activeHitRegion ? textTarget(el) : null
  const styleT = el && !activeHitRegion ? styleTarget(el) : null
  const hit = el?.level === 0 && el.overlap ? el.overlap.items[el.overlap.index] : undefined
  const name = el ? activeHitRegion?.label ?? hit?.name ?? levelName(el.chain, el.level, el.text) : '框选区域'
  const fontPx = el && !activeHitRegion ? pxOf(el.style.fontSize) : null
  const fs = fieldState(el && !activeHitRegion ? styleTargetFor(el, 'fontSize') : null, 'fontSize')
  const fontValue = fs.mode === 'literal' ? splitUnit(fs.value)?.n ?? fontPx : fontPx
  const colorHex = el && !activeHitRegion ? hexOf(el.style.color) : null
  const hasText = Boolean(el?.text && !activeHitRegion)
  const clip = el && layerClipFor(live.tracks, el.chain.slice(el.level).map(item => item.src), live.time, el.sequence, live.clipSeqIds)
  const role = !el ? 'review' : (activeHitRegion?.kind === 'text' || hasText || el.sequence?.fmNativeKind === 'text') ? 'subtitle' : 'visual'

  const selected = el?.chain[el.level]
  const editable = textT ?? styleT
  const src = editable?.src ?? selected?.src
  const fileHash = editable?.fileHash ?? selected?.source?.fileHash
  const label = el?.text && el.text !== name ? name + ' · ' + el.text.slice(0, 36) : name
  const time = toTimecode(frame, live.fps)
  const source = el && src && fileHash && state?.sourceHash && state.projectId === live.projectId ? {
    src, fileHash, projectId: state.projectId, baseVersion: state.version, sourceHash: state.sourceHash,
    description: [label, el.sequence?.name, time, '位置 ' + Math.round(rect.x * 100) + '% / ' + Math.round(rect.y * 100) + '%'].filter(Boolean).join(' · '),
  } : undefined

  return (
    <AnnotationBar actions={annotation} target={{ label, rect, source }} time={time}
      anchor={{ left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height }}
      stage={stage} disabled={disabled} close={() => { live.previewReset(); live.clearSelection() }}
      expanded={Boolean(drawer)} collapse={() => { live.previewReset(); setDrawer(null) }} tools={<>
        <TrackCrew name={label} role={role} text={el?.text} disabled={disabled} dispatchTrackId={clip?.trackId ?? undefined}
          selection={{ frame, atSeconds: frame / live.fps, clipId: clip?.clipId, rect, src, sourceHash: state?.sourceHash ?? undefined }} />
        {!el && <span className="wb-annotation-label"><UiIcon icon={SemIcons.scan} size="xs" />{name}</span>}
        {el && (
          <Tip text="选择层级">
            <Button type="button" variant="ghost" size="xs" className="lve-btn lve-name" aria-pressed={drawer === 'layers'} onClick={() => toggle('layers')}>
              <UiIcon icon={SemIcons.layers} size="xs" />
              <span>{name}</span>
              <UiIcon icon={SemIcons.chevronDown} size="xs" className="lve-caret" />
            </Button>
          </Tip>
        )}
        {el && <i className="lve-sep" aria-hidden="true" />}
        {textT && (
          <Tip text={`文字 · ${textT.label}`}>
            <Button type="button" variant="ghost" size="icon-xs" className="lve-btn" aria-label="编辑文字" aria-pressed={drawer === 'text'} onClick={() => toggle('text')}>
              <UiIcon icon={SemIcons.text} size="xs" />
            </Button>
          </Tip>
        )}
        {el && hasText && (
          <Tip text="字号与排版">
            <Button type="button" variant="ghost" size="xs" className="lve-btn lve-val" aria-label="字号与排版" aria-pressed={drawer === 'type'} onClick={() => toggle('type')}>
              <span className="lve-glyph">Aa</span>
              {fontValue != null && <span className="num">{Number(fontValue.toFixed(1))}</span>}
            </Button>
          </Tip>
        )}
        {el && (hasText || styleT) && (
          <Tip text="颜色">
            <Button type="button" variant="ghost" size="xs" className="lve-btn" aria-label="颜色" aria-pressed={drawer === 'color'} onClick={() => toggle('color')}>
              <i className="lve-dot" style={{ background: el.style.color }} />
              {colorHex && <span className="num lve-hexmini">{colorHex.slice(1)}</span>}
            </Button>
          </Tip>
        )}
        {el && <i className="lve-sep" aria-hidden="true" />}
        {el && (
          <Tip text="详情">
            <Button type="button" variant="ghost" size="icon-xs" className="lve-btn" aria-label="详情" aria-pressed={drawer === 'more'} onClick={() => toggle('more')}>
              <UiIcon icon={SemIcons.more} size="xs" />
            </Button>
          </Tip>
        )}
        {live.edits > 0 && (
          <Tip text="撤销上一处修改（⌘Z）">
            <Button type="button" variant="ghost" size="icon-xs" className="lve-btn" aria-label="撤销" disabled={disabled} onClick={() => { live.undo() }}>
              <UiIcon icon={SemIcons.undo} size="xs" />
            </Button>
          </Tip>
        )}
        {stale && <UiIcon icon={SemIcons.loading} size="xs" className="lve-spin" label="正在写回源码" />}
      </>}>
      {live.commit.error && (
        <NoticeBanner className="lve-msg" tone="error" title="写回失败" body={live.commit.error.message}
          dismiss={{ label: '知道了', onClick: live.dismissCommitError }} />
      )}

      {drawer && (
        <div className="lve-drawer" key={drawer}>
          {drawer === 'layers' && el && <LayersDrawer live={live} disabled={disabled} />}
          {drawer === 'text' && textT && <TextDrawer live={live} target={textT} disabled={disabled} />}
          {drawer === 'type' && el && <TypeDrawer live={live} disabled={disabled} onAi={focusNote} />}
          {drawer === 'color' && el && <ColorDrawer live={live} disabled={disabled} onAi={focusNote} />}
          {drawer === 'more' && el && <MoreDrawer live={live} />}
        </div>
      )}
    </AnnotationBar>
  )
}

/* ── 第二级：层级 ── */
function LayersDrawer({ live, disabled }: { live: LivePreview; disabled: boolean }) {
  const el = live.selection?.kind === 'element' ? live.selection.element : null
  const overlapRef = useSlidingIndicator({ activeKey: el?.level === 0 ? el.overlap?.index : null })
  const levelRef = useSlidingIndicator({ activeKey: el?.level })
  if (!el) return null
  const rows = el.chain.map((item, i) => ({ item, i })).reverse()
  return (
    <>
      {el.overlap && el.overlap.items.length > 1 && <>
        <div className="lve-head">此处遮挡 <span>前 → 后</span></div>
        <div ref={overlapRef} className="lve-list fm-slide" role="listbox" aria-label="此处遮挡顺序">
          <span className="fm-slide-thumb" aria-hidden="true" />
          {el.overlap.items.map((item, index) => (
            <Button key={index} type="button" variant="ghost" size="xs" role="option" className="lve-item"
                    aria-selected={el.level === 0 && index === el.overlap?.index} disabled={disabled}
                    onClick={() => live.selectOverlap(el.overlap!.token, index)}>
              <span className="lve-depth num">{index + 1}</span>
              <span className="lve-item-name">{item.name}</span>
              <span className="lve-item-src num">{shortSrc(item.src)}</span>
            </Button>
          ))}
        </div>
      </>}
      <div className="lve-head">层级 <span>外 → 内</span></div>
      <div ref={levelRef} className="lve-list fm-slide" role="listbox" aria-label="组件层级">
        <span className="fm-slide-thumb" aria-hidden="true" />
        {rows.map(({ item, i }) => (
          <Button key={i} type="button" variant="ghost" size="xs" role="option" aria-selected={i === el.level} className="lve-item"
                  disabled={disabled}
                  style={{ paddingLeft: 8 + Math.min(rows.length - 1 - rows.findIndex((r) => r.i === i), 6) * 8 }}
                  onClick={() => live.selectLevel(i)}>
            <span className="lve-item-name">{item.name}</span>
            <span className="lve-item-src num">{shortSrc(item.src)}</span>
          </Button>
        ))}
      </div>
    </>
  )
}

/* ── 第二级：文字 ── */
function TextDrawer({ live, target, disabled }: { live: LivePreview; target: NonNullable<ReturnType<typeof textTarget>>; disabled: boolean }) {
  const [text, setText] = useState(target.value)
  const changed = text !== target.value
  const { setAdjusting } = live
  useEffect(() => {
    setAdjusting(changed)
    return () => setAdjusting(false)
  }, [changed, setAdjusting])
  const apply = () => { if (!disabled && changed) live.commitEdit({ src: target.src, path: target.path, value: text, expect: target.value, fileHash: target.fileHash }) }
  return (
    <>
      <div className="lve-head">文字 <span>{target.label}</span></div>
      <textarea className="lve-text" value={text} rows={Math.min(5, Math.max(2, text.split('\n').length))} disabled={disabled}
                autoFocus onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); apply() } }} />
      <div className="lve-actions">
        <span className="lve-hint">⌘↵ 应用 · 写回 {shortSrc(target.src)}</span>
        <Button type="button" variant="ghost" size="xs" className="lve-ghost" disabled={!changed || disabled} onClick={() => setText(target.value)}>还原</Button>
        <Button type="button" variant="default" size="xs" className="lve-primary" disabled={!changed || disabled} onClick={apply}>应用</Button>
      </div>
    </>
  )
}

/** 计算出来的值（变量）：先说明来源，用户确认后才换成固定值 */
function ExprNote({ state, onFix, onAi }: { state: FieldState; onFix?: () => void; onAi?: () => void }) {
  if (state.mode === 'expr') return (
    <span className="lve-expr">
      <code>{state.code}</code>
      {onFix && <Button type="button" variant="ghost" size="xs" onClick={onFix}>只改这一处</Button>}
      {onAi && <Button type="button" variant="ghost" size="xs" onClick={onAi}>交给 AI</Button>}
    </span>
  )
  if (state.mode === 'none') return <span className="lve-expr">源码里没有可写的位置{onAi && <Button type="button" variant="ghost" size="xs" onClick={onAi}>交给 AI</Button>}</span>
  return null
}

/** 一个数值样式：滑杆 + 数字框，按源码里的单位读写 */
function StyleNumber({ live, el, prop, label, computed, range, disabled, onAi }: {
  live: LivePreview; el: NonNullable<ReturnType<typeof elOf>>; prop: string; label: string
  /** 源码里没有时用的计算值，以及它的单位 */
  computed: { n: number; unit: string } | null
  range: Record<string, { min: number; max: number; step: number }>
  disabled: boolean; onAi: () => void
}) {
  const target = styleTargetFor(el, prop)
  const state = fieldState(target, prop)
  const [fixed, setFixed] = useState(false)
  const original = state.mode === 'literal' ? state.value : null
  const parsed = state.mode === 'literal' ? splitUnit(state.value) : computed
  const unit = parsed?.unit ?? ''
  const r = range[unit] ?? range[''] ?? { min: 0, max: 100, step: 1 }
  const editable = Boolean(target) && Boolean(parsed) && (state.mode === 'literal' || state.mode === 'insert' || (state.mode === 'expr' && fixed))
  const n = parsed?.n ?? 0
  const toValue = (v: number) => joinUnit(v, unit, original ?? (unit ? '' : null))
  const preview = (v: number) => { if (target) live.previewStyle(target.level, prop, toValue(v)) }
  const commit = (v: number) => {
    if (disabled || !target) return
    const value = toValue(v)
    if (state.mode === 'literal') live.commitEdit({ src: target.src, path: ['style', prop], value, expect: state.value, fileHash: target.fileHash })
    else if (state.mode === 'insert') live.commitEdit({ src: target.src, path: ['style', prop], value, expect: null, fileHash: target.fileHash })
    else if (state.mode === 'expr') live.commitEdit({ src: target.src, path: ['style', prop], value, expect: null, expectCode: state.code, fileHash: target.fileHash })
  }
  return (
    <ParamRow label={label} disabled={!editable}
              note={state.mode === 'expr' && !fixed ? <ExprNote state={state} onFix={() => setFixed(true)} onAi={onAi} /> : state.mode === 'none' || !target ? <ExprNote state={{ mode: 'none' }} onAi={onAi} /> : null}>
      <Slider label={label} value={n} min={Math.min(r.min, n)} max={Math.max(r.max, n)} step={r.step} disabled={disabled || !editable} onInput={preview} onCommit={commit} onCancel={live.previewReset} />
      <ScrubNumber label={label} value={n} min={Math.min(r.min, n)} max={Math.max(r.max, n)} step={r.step} unit={unit || (prop === 'fontSize' ? 'px' : undefined)}
                   disabled={disabled || !editable} onInput={preview} onCommit={commit} onCancel={live.previewReset} />
    </ParamRow>
  )
}

const elOf = (live: LivePreview) => (live.selection?.kind === 'element' ? live.selection.element : null)

/* ── 第二级：字号与排版 ── */
function TypeDrawer({ live, disabled, onAi }: { live: LivePreview; disabled: boolean; onAi: () => void }) {
  const el = elOf(live)
  if (!el) return null
  const target = styleTargetFor(el, 'fontSize')
  const fontPx = pxOf(el.style.fontSize)
  const lhPx = pxOf(el.style.lineHeight)
  const lsPx = pxOf(el.style.letterSpacing)
  const weightTarget = styleTargetFor(el, 'fontWeight')
  const weight = fieldState(weightTarget, 'fontWeight')
  const weightValue = weight.mode === 'literal' ? Number(weight.value) : Number(el.style.fontWeight) || 400
  const weightEditable = Boolean(weightTarget) && weight.mode !== 'none' && weight.mode !== 'expr'
  const commitWeight = (w: number) => {
    if (disabled || !weightTarget) return
    if (weight.mode === 'literal') live.commitEdit({ src: weightTarget.src, path: ['style', 'fontWeight'], value: typeof weight.value === 'string' ? String(w) : w, expect: weight.value, fileHash: weightTarget.fileHash })
    else live.commitEdit({ src: weightTarget.src, path: ['style', 'fontWeight'], value: w, expect: null, fileHash: weightTarget.fileHash })
  }
  return (
    <>
      <div className="lve-head">字号与排版 {target ? <span>写回 {target.label}</span> : <span>只读</span>}</div>
      <StyleNumber live={live} el={el} prop="fontSize" label="字号" disabled={disabled} onAi={onAi}
                   computed={fontPx != null ? { n: fontPx, unit: '' } : null}
                   range={{ '': { min: 8, max: 300, step: 1 }, px: { min: 8, max: 300, step: 1 }, em: { min: 0.2, max: 8, step: 0.05 }, rem: { min: 0.2, max: 8, step: 0.05 } }} />
      <StyleNumber live={live} el={el} prop="lineHeight" label="行高" disabled={disabled} onAi={onAi}
                   computed={lhPx != null && fontPx ? { n: Number((lhPx / fontPx).toFixed(2)), unit: '' } : { n: 1.2, unit: '' }}
                   range={{ '': { min: 0.6, max: 3, step: 0.01 }, px: { min: 4, max: 400, step: 1 }, em: { min: 0.6, max: 3, step: 0.01 } }} />
      <StyleNumber live={live} el={el} prop="letterSpacing" label="字距" disabled={disabled} onAi={onAi}
                   computed={{ n: lsPx ?? 0, unit: 'px' }}
                   range={{ em: { min: -0.2, max: 0.5, step: 0.005 }, px: { min: -20, max: 60, step: 0.5 }, '': { min: -20, max: 60, step: 0.5 } }} />
      <ParamRow label="字重" disabled={!weightEditable} note={weight.mode === 'expr' ? <ExprNote state={weight} onAi={onAi} /> : null}>
        <Segmented label="字重" value={weightValue} disabled={disabled || !weightEditable} onChange={commitWeight}
                   options={[300, 400, 500, 600, 700, 800].map((w) => ({ value: w, label: <span className="num">{w}</span>, title: `字重 ${w}` }))} />
      </ParamRow>
    </>
  )
}

/* ── 第二级：颜色 ── */
function ColorDrawer({ live, disabled, onAi }: { live: LivePreview; disabled: boolean; onAi: () => void }) {
  const el = elOf(live)
  if (!el) return null
  const target = styleTargetFor(el, 'color')
  const rows: { prop: string; label: string; computed: string }[] = [{ prop: 'color', label: '文字', computed: el.style.color }]
  if (!/rgba\(0,\s*0,\s*0,\s*0\)|transparent/.test(el.style.backgroundColor)) rows.push({ prop: 'backgroundColor', label: '底色', computed: el.style.backgroundColor })
  return (
    <>
      <div className="lve-head">颜色 {target ? <span>写回 {target.label}</span> : <span>只读</span>}</div>
      {rows.map((row) => <ColorRow key={row.prop} live={live} target={styleTargetFor(el, row.prop)} {...row} disabled={disabled} onAi={onAi} />)}
    </>
  )
}

function ColorRow({ live, target, prop, label, computed, disabled, onAi }: { live: LivePreview; target: StyleTarget | null; prop: string; label: string; computed: string; disabled: boolean; onAi: () => void }) {
  const state = fieldState(target, prop)
  const [fixed, setFixed] = useState(false)
  const literal = state.mode === 'literal' && typeof state.value === 'string' ? hexOf(state.value) ?? state.value : null
  const value = literal ?? hexOf(computed) ?? computed
  const editable = Boolean(target) && (state.mode === 'literal' || state.mode === 'insert' || (state.mode === 'expr' && fixed))
  const commit = (hex: string) => {
    if (disabled || !target) return
    if (state.mode === 'literal') live.commitEdit({ src: target.src, path: ['style', prop], value: hex, expect: state.value, fileHash: target.fileHash })
    else if (state.mode === 'insert') live.commitEdit({ src: target.src, path: ['style', prop], value: hex, expect: null, fileHash: target.fileHash })
    else if (state.mode === 'expr') live.commitEdit({ src: target.src, path: ['style', prop], value: hex, expect: null, expectCode: state.code, fileHash: target.fileHash })
  }
  return (
    <ParamRow label={label} disabled={!editable}
              note={state.mode === 'expr' && !fixed ? <ExprNote state={state} onFix={() => setFixed(true)} onAi={onAi} /> : state.mode === 'none' || !target ? <ExprNote state={{ mode: 'none' }} onAi={onAi} /> : null}>
      <ColorField label={label} value={value} disabled={disabled || !editable}
                  onInput={(hex) => { if (target) live.previewStyle(target.level, prop, hex) }} onCommit={commit} onCancel={live.previewReset} />
    </ParamRow>
  )
}

/** 详情里的一块（第三级）：标题行带摘要值，点开才展开内容 */
function MoreSection({ title, value, children, open, onToggle }: { id: string; title: string; value: ReactNode; children: ReactNode; open: boolean; onToggle: () => void }) {
  return (
    <div className="lve-sec" data-open={open || undefined}>
      <Button type="button" variant="ghost" size="xs" className="lve-sec-head" aria-expanded={open} onClick={onToggle}>
        <span>{title}</span><span className="lve-sec-v">{value}</span><UiIcon icon={SemIcons.chevronDown} size="xs" className="lve-caret" />
      </Button>
      {open && <div className="lve-sec-body">{children}</div>}
    </div>
  )
}

/* ── 第二级：详情；里面每一块是第三级，点开才展开 ── */
function MoreDrawer({ live }: { live: LivePreview }) {
  const el = live.selection?.kind === 'element' ? live.selection.element : null
  const [open, setOpen] = useState<string | null>('time')
  const [copied, setCopied] = useState(false)
  if (!el) return null
  const fps = live.fps
  const pct = (n: number) => `${Math.round(n * 100)}%`
  const src = el.chain[el.level]?.src ?? el.src
  const textT = textTarget(el)
  const copy = () => { if (src) void navigator.clipboard?.writeText(src).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1200) }) }
  const toggle = (id: string) => setOpen(open === id ? null : id)
  return (
    <>
      <div className="lve-head">详情</div>
      <MoreSection id="time" open={open === 'time'} onToggle={() => toggle('time')} title="时间" value={<span className="num">{el.sequence ? toTimecode(el.sequence.from, fps) : toTimecode(el.frame, fps)}</span>}>
        {el.sequence ? (
          <dl className="lve-dl">
            <div><dt>片段</dt><dd>{el.sequence.name}</dd></div>
            <div><dt>范围</dt><dd className="num">{toTimecode(el.sequence.from, fps)} – {toTimecode(el.sequence.from + el.sequence.duration, fps)}</dd></div>
            <div><dt>当前</dt><dd className="num">{toTimecode(el.frame, fps)} · 第 {el.frame} 帧</dd></div>
          </dl>
        ) : <p className="lve-hint">不在任何片段里 · 第 {el.frame} 帧</p>}
        {el.sequence && <Button type="button" variant="ghost" size="xs" className="lve-ghost lve-wide" onClick={() => live.seekFrame(el.sequence!.from)}>跳到片段开头</Button>}
      </MoreSection>
      <MoreSection id="box" open={open === 'box'} onToggle={() => toggle('box')} title="位置" value={<span className="num">{pct(el.rect.x)}, {pct(el.rect.y)}</span>}>
        <dl className="lve-dl lve-grid">
          <div><dt>X</dt><dd className="num">{pct(el.rect.x)}</dd></div>
          <div><dt>Y</dt><dd className="num">{pct(el.rect.y)}</dd></div>
          <div><dt>宽</dt><dd className="num">{pct(el.rect.w)}</dd></div>
          <div><dt>高</dt><dd className="num">{pct(el.rect.h)}</dd></div>
        </dl>
      </MoreSection>
      <MoreSection id="src" open={open === 'src'} onToggle={() => toggle('src')} title="源码" value={<span className="num">{shortSrc(src)}</span>}>
        <dl className="lve-dl">
          <div><dt>位置</dt><dd><Button type="button" variant="ghost" size="xs" className="lve-link num" onClick={copy}>{src}<UiIcon icon={copied ? SemIcons.check : SemIcons.copy} size="xs" /></Button></dd></div>
          {textT && textT.src !== src && <div><dt>文字</dt><dd className="num">{textT.label} · {shortSrc(textT.src)}</dd></div>}
          <div><dt>标签</dt><dd className="num">&lt;{el.tag}&gt;</dd></div>
        </dl>
      </MoreSection>
      <MoreSection id="css" open={open === 'css'} onToggle={() => toggle('css')} title="计算样式" value={<UiIcon icon={SemIcons.code} size="xs" />}>
        <dl className="lve-dl">
          <div><dt>字体</dt><dd>{el.style.fontFamily.split(',')[0].replace(/"/g, '')}</dd></div>
          <div><dt>字号</dt><dd className="num">{el.style.fontSize} · {el.style.fontWeight}</dd></div>
          <div><dt>行高</dt><dd className="num">{el.style.lineHeight}</dd></div>
          <div><dt>透明</dt><dd className="num">{el.style.opacity}</dd></div>
        </dl>
      </MoreSection>
    </>
  )
}
