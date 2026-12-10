import { useState } from 'react'
import { useReducedMotion } from 'motion/react'
import type { ChatMessageToolCall } from '@/api/types/chat'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { ToolIcon } from '@/features/chat/components/ToolIcons'
import { AnimatedHeight } from '@/features/chat/components/AnimatedHeight'
import { shortArgs, stripWorktreePrefix } from '@/features/chat/components/toolDisplay'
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
  const reduce = useReducedMotion() ?? false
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

/** 一行文案：动词按工具与状态选（正在读 / 读了），对象取最有信息量的那个字段，文件名另给图标。 */
export function describeCall(call: ChatMessageToolCall, live: boolean): { verb: string; object: string; file: string | null } {
  const n = call.name.toLowerCase()
  const raw = call.arguments ? stripWorktreePrefix(call.arguments) : ''
  let parsed: Record<string, unknown> | null = null
  try { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v as Record<string, unknown> } catch { /* 非 JSON */ }
  const str = (k: string) => { const v = parsed?.[k]; return typeof v === 'string' && v.trim() ? v.trim() : '' }
  const path = shortPath(str('file_path') || str('path') || str('file') || str('filename'))
  const base = path ? (path.split('/').pop() || path) : ''
  const tense = (doing: string, done: string) => (live ? doing : done)
  if (n === 'read' || n.includes('read_file') || n.includes('readfile')) return { verb: tense('正在读', '读了'), object: path, file: base || null }
  if (n === 'read_image' || n === 'imageview' || n === 'view_image') return { verb: tense('正在看图', '看了图'), object: path || str('imagePath'), file: base || null }
  if (n === 'write' || n.includes('write') || n.includes('edit') || n.includes('str_replace') || n === 'filechange' || n === 'apply_patch') return { verb: tense('正在写', '写了'), object: path, file: base || null }
  if (n.includes('bash') || n.includes('shell') || n === 'commandexecution' || n.includes('terminal')) {
    const cmd = str('command') || str('cmd') || shortArgs(raw)
    return { verb: tense('正在运行', '运行了'), object: compressCommand(cmd), file: null }
  }
  if (n.includes('glob') || n === 'ls' || n.includes('list_dir')) return { verb: tense('正在找', '找了'), object: str('pattern') || path || shortArgs(raw), file: null }
  if (n.includes('grep') || n.includes('search') && !n.includes('web')) return { verb: tense('正在搜', '搜了'), object: str('pattern') || str('query') || shortArgs(raw), file: null }
  if (n.includes('web_search') || n === 'websearch') return { verb: tense('正在查', '查了'), object: str('query') || shortArgs(raw), file: null }
  if (n.includes('fetch') || n.includes('http')) return { verb: tense('正在读网页', '读了网页'), object: str('url') || shortArgs(raw), file: null }
  if (n === 'plan' || n === 'todo_write' || n === 'update_plan') return { verb: tense('正在整理计划', '整理了计划'), object: shortArgs(raw).replace(/^更新任务清单 · /, ''), file: null }
  if (n === 'imagegeneration') return { verb: tense('正在生成参考图', '生成了参考图'), object: str('prompt'), file: null }
  if (n === 'askuserquestion' || n.includes('request_user_input')) return { verb: tense('正在提问', '向你提问'), object: '', file: null }
  return { verb: tense(`正在调用 ${call.name}`, `调用了 ${call.name}`), object: shortArgs(raw), file: null }
}

/** 路径只留认得出的部分：技能包内文件从技能名起算（music-mv/SKILL.md），不把 .fengmotion/skills/ 前缀摆给用户。 */
function shortPath(path: string): string {
  return path.replace(/^(?:\.\/)?\.fengmotion\/skills\//, '')
}

/** 命令压缩成一眼能认的样子：剥掉外层 bash/zsh/sh -lc 外壳与脚本长路径前缀，保留真正执行的命令。 */
function compressCommand(cmd: string): string {
  let s = cmd.replace(/\s+/g, ' ').trim()
  const shellWrapped = s.match(/^(?:\/[^\s]*\/)?(?:bash|zsh|sh)\s+-[a-z]*c\s+(['"])([\s\S]*)\1$/)
  if (shellWrapped) {
    s = shellWrapped[2].trim()
  } else {
    s = s.replace(/^(?:\/[^\s]*\/)?(?:bash|zsh|sh)\s+-[a-z]*c\s+/, '').trim()
  }
  s = s.replace(/(?:^|\s)(?:python3?|node|npx|bash|sh)\s+(?:[^\s]*\/)?([^\s/]+\.(?:py|mjs|js|sh|ts))/g, (_m, script: string) => ` ${script}`).trim()
  s = s.replace(/(?:^|\s)[^\s]*\/([^\s/]+)/g, (_m, tail: string) => ` ${tail}`).trim()
  return s.length > 72 ? `${s.slice(0, 72)}…` : s
}
