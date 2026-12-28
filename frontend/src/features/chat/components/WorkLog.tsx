import { useState } from 'react'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import type { ChatMessageToolCall } from '@/api/types/chat'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { ToolIcon } from '@/features/chat/components/ToolIcons'
import { AnimatedHeight } from '@/features/chat/components/AnimatedHeight'
import { describeCall } from '@/features/chat/components/toolDisplay'
import '@/features/chat/styles/components/work-log.css'

/**
 * 工作过程块（与 StreamingReasoningBlock「思考过程」完全对齐同一套视觉语言）：
 * 1) 头部一行图标 + 标题（正在执行 ↔ 执行过程）+ 折叠箭头，运行中克制聚光扫光；
 * 2) 展开后使用与思考块完全一致的 1.5px 左侧细引导线与 12.5px 限高列表，每个动作一行；
 * 3) 收起时在标题右侧显示动作摘要，随时可手动展开或折叠。
 */
export function WorkLog({ calls, running, stopped = false, failed = false, compact = false, defaultOpen }: {
  calls: ChatMessageToolCall[]
  running: boolean
  stopped?: boolean
  failed?: boolean
  /** 工作台左栏：更小的字与行高 */
  compact?: boolean
  /** 初始展开状态；默认展开，与思考块一致 */
  defaultOpen?: boolean
}) {
  const reduce = useReducedMotion()
  const [manualOpen, setManualOpen] = useState<boolean | null>(null)
  if (calls.length === 0) return null

  const open = manualOpen ?? (defaultOpen ?? true)
  const hasLive = running && calls.some((c) => c.done !== true)
  const failedCount = calls.filter((c) => c.isError).length
  const primary = calls.find((c) => running && c.done !== true) ?? calls[calls.length - 1]
  const primaryDesc = describeCall(primary, running && primary.done !== true)
  const title = hasLive ? '正在执行' : '执行过程'
  const summaryMeta = calls.length > 1 ? `${calls.length} 个动作` : ''
  const collapsedPreview = !open
    ? [summaryMeta, [primaryDesc.verb, primaryDesc.object].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
    : summaryMeta

  return (
    <section
      className="wl-root"
      data-streaming={hasLive || undefined}
      data-open={open || undefined}
      data-compact={compact || undefined}
    >
      <button
        type="button"
        className="wl-head"
        aria-expanded={open}
        onClick={() => setManualOpen(!open)}
      >
        <ToolIcon name={primary.name} className="wl-head-icon" />
        <span className="wl-title-wrap">
          <span className={hasLive ? 'wl-title wl-title--live' : 'wl-title'}>
            {title}
          </span>
        </span>
        {collapsedPreview ? <span className="wl-preview" title={collapsedPreview}>{collapsedPreview}</span> : null}
        {failedCount > 0 ? <span className="wl-head-err">{failedCount} 失败</span> : null}
        <UiIcon
          icon={SemIcons.collapse}
          className={`wl-caret${open ? ' is-open' : ''}`}
          aria-hidden
        />
      </button>

      <AnimatedHeight enabled={!reduce}>
        {open ? (
          <div className="wl-body-wrap">
            <div className="wl-viewport">
              <ul className="wl" data-compact={compact || undefined}>
                {calls.map((call, i) => {
                  const live = running && call.done !== true
                  const state = call.isError ? 'failed' : live ? 'live' : call.done === true ? 'done' : stopped ? 'stopped' : failed ? 'unfinished' : 'pending'
                  const { verb, object } = describeCall(call, live)
                  return (
                    <li key={call.callId ?? `${call.name}-${i}`} className="wl-row" data-state={state}>
                      <span className="wl-icon"><ToolIcon name={call.name} /></span>
                      <span className={`wl-text${live ? ' wl-text--live' : ''}`}>
                        <span className="wl-verb">{verb}</span>
                        {object ? <span className="wl-object" title={object}>{object}</span> : null}
                      </span>
                      {state === 'failed' ? <span className="wl-flag" data-tone="error">失败</span>
                        : state === 'stopped' ? <span className="wl-flag">已停止</span>
                        : state === 'unfinished' ? <span className="wl-flag" data-tone="error">未完成</span> : null}
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        ) : null}
      </AnimatedHeight>
    </section>
  )
}
