import React, { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import '@/features/chat/styles/components/target-pill.css'
import type { TargetSnapshot } from '@/features/chat/hooks/useDraftStore'
import { resolveSendPlan, describeSendPlan } from '@/features/chat/model/sendPlan'
import { formatDuration, formatMediaTime, formatTenths, formatSelectionRange } from '@/shared/lib/time'

export interface TargetSummaryPillProps {
  /** 目标版本号 */
  version?: string | number | null
  /**
   * 目标版本属于哪条序列（场景版本 / 编辑器试片 / 工作流产物）。
   *
   * <p>跨序列比大小是错的：试片第 2 次导出与场景 v4 不是同一套编号。
   * 没有它就只能降级 —— 不比较、不报「历史」。</p>
   */
  versionSeries?: 'scene' | 'editor' | 'workflow' | null
  /**
   * 当前工程版本号（**只有可信时才传**）。
   *
   * <p>后端版本读不到时不要传数字，改传 `versionUnconfirmed`——
   * 否则会拿「已知画面最高」去断言「基准工程已更新至 vN」。</p>
   */
  stageLeadVersion?: number | null
  /**
   * 工程版本是否**未能确认**。
   *
   * <p>为真时：目标版本与工程版本的比较不成立，界面只能说
   * 「工程版本未确认」，不能说「已过期」或「已推进至 vN」。</p>
   */
  versionUnconfirmed?: boolean
  /** 作用范围 */
  scope?: 'project' | 'scene' | 'selection'
  /** 目标引用（包含时间/区域） */
  targetSnapshot?: TargetSnapshot | null
  renderNoteDetails?: (close: () => void) => React.ReactNode
  /** 时间段选区 */
  rangeSpan?: { start: number; end: number } | null
  /** 关联素材引用 */
  references?: Array<{ id: string; role: string; label?: string; [key: string]: any }>
  /** 切到最新工程画面核对重新选择 */
  onLocateFrame?: (id: string) => void
  onViewLead?: () => void
  /** 恢复工程至此历史版本 */
  onRestoreVersion?: (version: number) => void
  /** 显式移除目标（修改模式下改回整片；只提问时不再带画面引用） */
  onRemoveTarget?: () => void
  /** 清理时间段选区 */
  onClearRange?: () => void
  /** 重置作用范围 */
  onResetScope?: () => void
  /** 意图切换：修改视频 或 关于此提问 */
  onIntentChange?: (intent: 'modify' | 'query') => void
  /** 草稿级的意图：没有 targetSnapshot 时也能记住「这句是提问还是修改」 */
  draftIntent?: 'modify' | 'query'
  /** 续改保护模式：target_required（缺目标须拦截）/ whole_confirmed（已确认整片） */
  continuationScopeMode?: 'target_required' | 'whole_confirmed' | null
  /** 当前会话是否已归属项目：没有项目时改不了工程，要如实拦下 */
  hasProject?: boolean
  /** 会话是否已保存到服务端：本地草稿即使有项目也发不出修改 */
  isServerSession?: boolean
  /** 界面模式：紧凑（工作台窄栏）或标准（对话区居中） */
  layoutMode?: 'compact' | 'normal'
  /** 调用方已有独立引用入口时，目标摘要不重复显示素材数量。 */
  showReferenceCount?: boolean
}

function fmtPrecise(seconds: number | undefined): string {
  if (seconds === undefined || isNaN(seconds)) return '00:00.000'
  return formatMediaTime(seconds)
}

export function TargetSummaryPill({
  version,
  versionSeries,
  stageLeadVersion,
  versionUnconfirmed = false,
  scope = 'project',
  targetSnapshot,
  renderNoteDetails,
  rangeSpan,
  references = [],
  onViewLead,
  onLocateFrame,
  onRestoreVersion,
  onRemoveTarget,
  onClearRange,
  onResetScope,
  draftIntent,
  continuationScopeMode,
  hasProject = true,
  isServerSession = true,
  layoutMode = 'compact',
  showReferenceCount = true,
}: TargetSummaryPillProps) {
  const [expanded, setExpanded] = useState(false)
  const [confirmRemoveGlobal, setConfirmRemoveGlobal] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  /* 详情是浮层：点到外面或按 Esc 就收起，不会一直挡在输入框上 */
  useEffect(() => {
    if (!expanded && !confirmRemoveGlobal) return
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) { setExpanded(false); setConfirmRemoveGlobal(false) }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      e.preventDefault()
      if (confirmRemoveGlobal) setConfirmRemoveGlobal(false)
      else setExpanded(false)
      wrapRef.current?.querySelector<HTMLButtonElement>('.tp-target-main')?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [expanded, confirmRemoveGlobal])

  /* 意图与去向一律来自共享判定（{@link resolveSendPlan}），本组件不再自己算。
     历史 bug：组件与发送各写一套判定，显示与实际发送分叉。
     现在显示什么、发出去是什么，是同一个函数的同一个结果。 */
  const plan = resolveSendPlan({
    targetSnapshot: targetSnapshot ?? null,
    draftIntent,
    continuationScopeMode,
    hasProject,
    isServerSession,
  })
  const planCopy = describeSendPlan(plan)

  // 综合从 targetSnapshot 或独立 props 获取有效数据
  const effectiveVersion = targetSnapshot?.version ?? (version !== undefined && version !== null ? Number(version) : null)
  /**
   * 版本来源以**快照自己记的**为准。
   *
   * <p>为什么不能直接用调用方传的 `versionSeries`：那是「当前预览」的来源。
   * 用户可以先固化目标、再切换预览 —— 那时快照里的版本号与当前预览已不是同一画面。
   * 用新预览的来源去解释旧快照的数字，就会把试片导出次数当成场景版本参与比较。</p>
   *
   * <p>旧快照没有 `versionSeries` → 来源不明，**降级**：不比较、不断言。
   * 只有完全没有快照时，才退回调用方传的来源（那对应「当前画面」语义）。</p>
   */
  const effectiveSeries: 'scene' | 'editor' | 'workflow' | null = targetSnapshot
    ? (targetSnapshot.versionSeries ?? null)
    : (versionSeries ?? null)
  /**
   * 快照写入时版本是否已确认。旧快照没有该字段 → 视为未确认（保守）。
   * 没有快照时用调用方传的 `versionUnconfirmed`。
   */
  const effectiveConfirmed = targetSnapshot
    ? (targetSnapshot.versionConfirmed === true)
    : !versionUnconfirmed
  const notes = targetSnapshot?.timelineNotes?.entries
  const elements = targetSnapshot?.sourceNotes?.entries
  const sourceBatch = elements && elements.length > 1 ? elements.map(s => ({ id: s.src, label: s.description })) : null
  const batch = sourceBatch ?? (notes && notes.length > 1 ? notes : null)
  const showNotes = (elements?.length || notes?.length) && renderNoteDetails
  const hasRegions = notes?.some(entry => entry.capture?.kind === 'region')
  const effectiveRange = targetSnapshot?.rangeSpan ?? rangeSpan
  const clip = effectiveRange && targetSnapshot?.references?.find(ref => ref.role === 'target' && ref.kind === 'preview')?.clipIdentity
  const clipLabel = typeof clip?.clipName === 'string' ? clip.clipName.trim() : ''
  const liveClip = clipLabel && typeof clip.visualId === 'string' && clip.visualId.startsWith('worktree:')
  const rangeLabel = effectiveRange ? formatSelectionRange(effectiveRange.start, effectiveRange.end) : null
  const effectiveScope = targetSnapshot?.scope ?? scope
  const hasBbox = Boolean(targetSnapshot?.bbox)
  const frame = !batch && !effectiveRange && effectiveScope !== 'project'
    ? targetSnapshot?.references?.find((ref) => ref.role === 'target' && ref.kind === 'preview' && Number.isFinite(ref.timeSeconds))
    : undefined
  const frameTime = frame ? formatTenths(frame.timeSeconds) : null
  const thumbnail = frame && targetSnapshot?.previewImage?.startsWith('data:image/') ? targetSnapshot.previewImage : null
  const hasVersion = effectiveVersion !== null && effectiveVersion !== undefined
  /* 历史判断必须同时满足：
     1. 目标版本属于**场景序列**（跨序列不能比大小）；
     2. 工程版本**可信**（未确认时不做断言）。
     两者缺一就降级：不标「已过期历史」，也不说「已推进至 vN」。 */
  const canCompareWithProject = Boolean(
    hasVersion &&
      effectiveSeries === 'scene' &&
      effectiveConfirmed &&
      !versionUnconfirmed &&
      stageLeadVersion !== null && stageLeadVersion !== undefined,
  )
  const isHistorical = canCompareWithProject && Number(effectiveVersion) < Number(stageLeadVersion)

  const parts: string[] = []
  if (sourceBatch || liveClip || targetSnapshot?.liveRangeHash || notes?.some(entry => entry.capture?.source === 'live')) {
    parts.push('工作稿')
  } else if (isHistorical) {
    parts.push(`已过期历史 v${effectiveVersion}`)
  } else if (hasVersion) {
    /* 有版本但工程版本未确认：如实说「版本待确认」，不暗示它是最新或历史 */
    if (effectiveSeries === 'scene') {
      /* 场景版本：写入时未确认或当前工程版本未确认，都要如实标出 */
      if (!effectiveConfirmed || versionUnconfirmed) parts.push(`v${effectiveVersion} · 工程版本未确认`)
      else parts.push(`v${effectiveVersion}`)
    } else if (effectiveSeries) {
      /* 试片/工作流产物的版本号要带来源，避免被当成项目版本号 */
      const label = effectiveSeries === 'editor' ? '试片' : '工作流'
      parts.push(`${label} v${effectiveVersion}`)
    } else {
      /* 来源不明（旧快照）：不声称它是场景版本 */
      parts.push(`v${effectiveVersion} · 来源未记录`)
    }
  }

  /* 拦截态：直接说清「先确认目标 / 先关联项目」。
     不能落到下面的「全局工程」分支 —— 那会让人以为这次要改整个工程，
     而实际上这条消息根本发不出去。 */
  /* 只提问时胶囊同样显示所引用的目标（发送时作为上下文带上），不再有「普通对话」空胶囊。 */
  if (plan.kind === 'blocked') {
    parts.push(planCopy.label)
  } else if (batch) {
    parts.push(`${batch.length} 处${sourceBatch ? '元素' : hasRegions ? '' : '轨道'}批注`)
  } else if (targetSnapshot?.annotation) {
    parts.push(targetSnapshot.annotation.label)
    if (frameTime) parts.push(frameTime)
  } else if (effectiveRange) {
    if (clipLabel) {
      if (typeof clip.trackName === 'string' && clip.trackName !== clipLabel) parts.push(clip.trackName)
      parts.push(clipLabel)
    }
    parts.push(rangeLabel ?? '')
  } else if (effectiveScope === 'project') {
    parts.push(
      hasVersion
        ? (isHistorical
            ? `基准工程已更新至 v${stageLeadVersion}`
            : (effectiveSeries === 'scene' && (!effectiveConfirmed || versionUnconfirmed)
                ? '整片 · 版本待确认'
                : (targetSnapshot && !effectiveSeries ? '整片 · 来源未记录' : '整片')))
        : '整片 · 尚无版本',
    )
  } else {
    parts.push(frameTime ?? '当前画面')
  }

  if (hasBbox && !targetSnapshot?.annotation) {
    parts.push('画面区域')
  }

  const extraRefs = (targetSnapshot?.references ?? references).filter((r) => r.role === 'context')
  if (showReferenceCount && extraRefs.length > 0) {
    parts.push(`${extraRefs.length}个素材`)
  }

  if (plan.kind === 'ask' && effectiveRange) {
    parts.push('只提问')
  }

  if (parts.length === 0) parts.push(planCopy.label)

  /* 没有指认时胶囊写「vN 整片」：版本与范围连成一个词组，读起来就是这次提交的目标。 */
  const summary = parts.length >= 2 && parts[1] === '整片' && /^v\d+$/.test(parts[0])
    ? [`${parts[0]} 整片`, ...parts.slice(2)].join(' · ')
    : parts.join(' · ')

  /* 移除目标之后会变成什么，要按**真实判定**说：只提问时移除后仍是只提问，
     不能一律承诺「改回整片」。 */
  /* 移除只清快照（见 onRemoveTarget），草稿级意图会**保留**；
     之后的发送判定读的就是草稿级那份。所以这里必须按「移除后真实留下的意图」算，
     不能优先沿用快照里的意图 —— 两者不同时，提示会和实际结果不一致。 */
  const afterRemove = resolveSendPlan({
    targetSnapshot: null,
    draftIntent,
    continuationScopeMode,
    hasProject,
    isServerSession,
  })
  const afterRemoveCopy = describeSendPlan(afterRemove)
  const removeHint = afterRemove.kind === 'modify'
    ? (afterRemove.scope === 'project' ? '移除目标（改回整片）' : '移除目标')
    : afterRemove.kind === 'ask'
      ? '移除目标（只提问，不带画面引用）'
      : `移除目标（移除后${afterRemoveCopy.label}）`
  const isCustomized = Boolean(effectiveRange || hasBbox || effectiveScope !== 'project' || isHistorical)

  /* 单轨统一模型（对标 T3 Code）：不再展示「修改工程 | 只提问」双轨切换栏，
     也没有「整片 · 尚无版本」这类默认常驻噪音胶囊——仅在用户明确圈定了时间段/画面区域、
     命中历史版本过期提醒、或处于拦截态（缺项目/未保存会话）时才按需显示紧凑目标胶囊。 */
  if (!isCustomized && plan.kind !== 'blocked') {
    return null
  }

  const handleRemoveClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    // 带有明确选区或为过期历史目标时，点击移除触发明确提示：将转为全片/全局修改
    if (isCustomized) {
      if (!confirmRemoveGlobal) {
        setConfirmRemoveGlobal(true)
        return
      }
    }
    setConfirmRemoveGlobal(false)
    if (onRemoveTarget) {
      onRemoveTarget()
    } else {
      onClearRange?.()
      onResetScope?.()
    }
  }

  const rangeAt = rangeLabel ? summary.indexOf(rangeLabel) : -1
  const summaryLead = rangeAt >= 0 ? summary.slice(0, rangeAt) : summary
  const summaryTail = rangeAt >= 0 && rangeLabel ? summary.slice(rangeAt + rangeLabel.length) : ''
  const toneOf = planCopy.tone
  const rangeRowLabel = plan.kind === 'modify' ? '带入范围' : plan.kind === 'ask' ? '仅查看范围' : '引用范围'
  const rangeText = effectiveRange && rangeLabel
    ? `${rangeLabel} · ${formatDuration(effectiveRange.end - effectiveRange.start)}`
    : effectiveScope === 'project'
      ? '整片工程'
      : frameTime ?? '当前画面'

  return (
    <div className={`wb-target-pill-wrap tp${layoutMode === 'normal' ? ' tp--normal' : ''}`} ref={wrapRef}>
      <div className="tp-bar" role="group" aria-label="当前引用目标">
        {/* 局部目标 / 历史版本提醒胶囊：点开查看基准版本与范围 */}
        <div className="wb-target-pill tp-target" data-historical={isHistorical || undefined} data-signal={rangeAt >= 0 && plan.kind !== 'blocked' ? 'range' : undefined} data-mode={plan.kind}>
          <button
            type="button"
            className="tp-target-main"
            aria-expanded={expanded}
            aria-haspopup="dialog"
            onClick={() => setExpanded((v) => !v)}
          >
            {thumbnail && !isHistorical ? <img className="tp-frame-preview" src={thumbnail} alt="" />
              : <UiIcon icon={isHistorical ? SemIcons.warning : SemIcons.target} size="xs" className="tp-target-icon" />}
            <span className="tp-target-text" title={batch ? batch.map((entry, i) => `[${i + 1}] ${entry.label}`).join('\n') : effectiveRange ? `${summary}（${fmtPrecise(effectiveRange.start)}–${fmtPrecise(effectiveRange.end)}）` : summary}>
              {summaryLead && <span className="tp-target-lead">{summaryLead}</span>}
              {rangeAt >= 0 && <span className="tp-target-range">{rangeLabel}</span>}
              {summaryTail && <span className="tp-target-lead">{summaryTail}</span>}
            </span>
            <UiIcon icon={SemIcons.collapse} size="xs" className={`tp-caret${expanded ? ' is-open' : ''}`} />
          </button>

          {isCustomized && (
            confirmRemoveGlobal ? (
              <span className="tp-confirm" role="group" aria-label="确认移除目标">
                <span>转为整片？</span>
                <button type="button" className="tp-confirm-yes" onClick={handleRemoveClick}>确认</button>
                <button type="button" className="tp-confirm-no" onClick={(e) => { e.stopPropagation(); setConfirmRemoveGlobal(false) }}>取消</button>
              </span>
            ) : (
              <button type="button" className="tp-remove" title={removeHint} aria-label={removeHint} onClick={handleRemoveClick}>
                <UiIcon icon={SemIcons.close} size="xs" />
              </button>
            )
          )}
        </div>
      </div>

      {expanded && (
        <div className="wb-target-details tp-pop" role="dialog" aria-label="修改目标详情">
          {/* 第一行就是这次发送会发生什么：和胶囊同源，不另起一套说法 */}
          <p className="tp-pop-plan" data-tone={toneOf}>
            <b>{planCopy.label}</b>
            <span>{planCopy.detail}</span>
          </p>

          {isHistorical ? (
            <div className="tp-warn">
              <p className="tp-warn-title">
                <UiIcon icon={SemIcons.warning} size="xs" />
                目标引用的基准版本已过期
              </p>
              <p className="tp-warn-body">
                草稿基于历史版本 <b>v{effectiveVersion}</b>，最新工程已到 <b>v{stageLeadVersion ?? '最新'}</b>。新版本的时间轴与画面可能已变动，不能直接套用。
              </p>
              <div className="tp-warn-actions">
                {onViewLead && (
                  <button type="button" className="tp-btn tp-btn--primary" onClick={() => { onViewLead(); setExpanded(false) }}>
                    <UiIcon icon={SemIcons.link} size="xs" /> 查看最新版画面
                  </button>
                )}
                {onRestoreVersion && effectiveVersion !== null && (
                  <button type="button" className="tp-btn" onClick={() => onRestoreVersion(Number(effectiveVersion))}>
                    恢复工程到 v{effectiveVersion}
                  </button>
                )}
              </div>
            </div>
          ) : null}

          <dl className="tp-rows">
            {!isHistorical && (
              <div className="tp-row">
                <dt>基准版本</dt>
                <dd className="num">{hasVersion ? `v${effectiveVersion}` : '尚未生成版本'}</dd>
              </div>
            )}
            <div className="tp-row">
              <dt>{rangeRowLabel}</dt>
              <dd className="num" style={showNotes ? { flex: 1, minWidth: 0, maxHeight: '32vh', overflowY: 'auto' } : undefined}>{showNotes ? renderNoteDetails(() => setExpanded(false)) : batch ? batch.map((entry, i) => <div key={entry.id}>[{i + 1}] {entry.label}</div>) : frame && onLocateFrame
                ? <Button type="button" size="sm" variant="ghost" className="tp-link" onClick={() => { onLocateFrame(frame.id); setExpanded(false) }}>
                    定位到 {rangeText}
                  </Button>
                : rangeText}</dd>
            </div>
            {hasBbox && (
              <div className="tp-row">
                <dt>画面选区</dt>
                <dd>已框选局部区域</dd>
              </div>
            )}
          </dl>

          {(targetSnapshot || isCustomized) && (
            <div className="tp-pop-foot">
              <button type="button" className="tp-link" onClick={handleRemoveClick}>{removeHint}</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
