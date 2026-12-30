import { permissionOptions, type PermissionMode } from '@/features/harness/model/harnesses'
import { StyleReferences } from '@/features/creation/StyleReferences'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useSendShortcut } from '@/features/chat/hooks/composer/useSendShortcut'
import { UiIcon, SemIcons, type IconSource } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/shared/ui/dropdown-menu'
import { ProjectFiles } from './ProjectFiles'
import './workbench-composer.css'

type Action = {
  id: string
  label: string
  hint: string
  icon: IconSource
  tone?: 'danger'
  disabled?: boolean
  separatorBefore?: boolean
  onSelect: () => void
}

type Props = {
  projectId: string
  focusRequestKey: number
  draft: string
  placeholder: string
  onUserInput: () => void
  onDraftChange: (text: string) => void
  onFlush: (text: string) => void
  onSubmit: (payload: { text: string }) => void
  onStop: () => void
  onFiles?: (files: File[]) => void
  canStop: boolean
  canRetry?: boolean
  onRetry?: () => void
  retryLabel?: string
  stopping: boolean
  busy: boolean
  uploading: boolean
  locked: boolean
  blockReason?: string | null
  engineStatusLabel: string | null
  addMenu: Action[]
  skillPicker: ReactNode
  modelPicker: ReactNode
  discussing: boolean
  canChangeMode: boolean
  permissionMode: PermissionMode
  permissionModes: PermissionMode[]
  onMode: (mode: PermissionMode) => void
  contextPanel: ReactNode
  tokens?: number
  windowSize?: number
  compacting: boolean
  canCompact: boolean
  supportsCompact: boolean
  onCompact: () => void
}

/** 文字、按钮和面板都跟随同一张输入卡排版。草稿由当前项目会话持有。 */
export function WorkbenchComposer(props: Props) {
  const { draft, focusRequestKey, canStop, stopping, locked, onFiles, discussing, onMode, compacting } = props
  const permission = permissionOptions.find(option => option.value === props.permissionMode)!
  const field = useRef<HTMLTextAreaElement>(null)
  const { compositionProps, onSendKeyDown, shortcut } = useSendShortcut()
  const [dragOver, setDragOver] = useState(false)
  const showRetry = !canStop && !draft.trim() && Boolean(props.canRetry && props.onRetry)
  const retryDisabled = compacting || locked || props.uploading || !!props.blockReason || props.busy
  const blocked = compacting || locked || props.uploading || !draft.trim() || !!props.blockReason || (props.busy && !canStop)
  const send = () => { if (!blocked) props.onSubmit({ text: draft }) }
  const action = stopping ? '正在停止' : canStop ? '停止生成' : compacting ? '正在压缩上下文' : props.uploading ? '附件上传中' : showRetry ? (props.retryLabel || '继续这一轮') : '发送'
  const percentage = props.tokens != null && props.tokens > 0 && props.windowSize
    ? Math.round(100 * props.tokens / props.windowSize) : null
  const contextLabel = percentage != null ? `上下文占用 ${percentage}%` : '上下文用量'
  const change = (text: string) => { props.onUserInput(); props.onDraftChange(text) }

  useEffect(() => {
    if (focusRequestKey > 0) field.current?.focus({ preventScroll: true })
  }, [focusRequestKey])

  const insertPath = (path: string) => {
    const start = field.current?.selectionStart ?? draft.length
    const end = field.current?.selectionEnd ?? start
    const inserted = `「${path}」`
    change(draft.slice(0, start) + inserted + draft.slice(end))
    const target = field.current
    requestAnimationFrame(() => {
      if (!target?.isConnected) return
      target.focus({ preventScroll: true })
      target.setSelectionRange(start + inserted.length, start + inserted.length)
    })
  }

  return (
    <div className="wc-input" data-drop={dragOver || undefined} data-ask={discussing || undefined}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (onFiles && !locked) setDragOver(true)
      }}
      onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragOver(false) }}
      onDrop={event => {
        if (!event.dataTransfer.files.length) return
        event.preventDefault()
        setDragOver(false)
        if (!locked) onFiles?.(Array.from(event.dataTransfer.files))
      }}>
      <Textarea ref={field} rows={2} className="wc-text composer-textarea" value={draft}
        aria-label="工作台对话输入框" placeholder={props.placeholder} readOnly={locked}
        {...compositionProps}
        onChange={event => change(event.currentTarget.value)}
        onBlur={event => props.onFlush(event.currentTarget.value)}
        onPaste={event => {
          if (locked || !onFiles || !event.clipboardData.files.length) return
          event.preventDefault()
          onFiles(Array.from(event.clipboardData.files))
        }}
        onKeyDown={event => onSendKeyDown(event, send)} />
      {dragOver && <div className="wc-drop">松开添加附件</div>}
      {!locked && !discussing && <StyleReferences draft={draft} change={change} />}
      <div className="wc-toolbar">
        <DropdownMenu>
          <HintTooltip label="添加素材与更多操作" side="top">
            <DropdownMenuTrigger asChild>
              <Button className="wc-plus" type="button" variant="ghost" size="icon-sm" aria-label="引用与清空" disabled={locked}>
                <UiIcon icon={SemIcons.plus} size="md" />
              </Button>
            </DropdownMenuTrigger>
          </HintTooltip>
          <DropdownMenuContent className="wc-menu" side="top" align="start" sideOffset={8} collisionPadding={10}>
            {props.addMenu.map(item => (
              <div key={item.id}>
                {item.separatorBefore && <DropdownMenuSeparator />}
                <DropdownMenuItem onSelect={item.onSelect} disabled={item.disabled} data-tone={item.tone}>
                  <UiIcon icon={item.icon} size="sm" />
                  <span>{item.label}<small>{item.hint}</small></span>
                </DropdownMenuItem>
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {props.skillPicker}
        <ProjectFiles key={props.projectId} projectId={props.projectId} onInsert={locked ? undefined : insertPath} />
        <DropdownMenu>
          <HintTooltip label={props.canChangeMode ? permission.label + ' · ' + permission.hint : '当前任务结束后可切换权限'} side="top">
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" className="wc-permission" data-mode={permission.value} aria-label={`执行权限：${permission.label}`}>
                <UiIcon icon={SemIcons[permission.icon]} size="sm" />
                <span>{permission.label}</span><UiIcon icon={SemIcons.chevronDown} size="xs" />
              </Button>
            </DropdownMenuTrigger>
          </HintTooltip>
          <DropdownMenuContent className="wc-menu wc-permissions" side="top" align="center" sideOffset={8} collisionPadding={10}>
            {permissionOptions.map(option => {
              const supported = props.permissionModes.includes(option.value)
              const reason = option.value === 'plan' ? '当前引擎不支持只读规划'
                : option.value === 'full_access' ? '当前引擎不支持完全访问' : '当前引擎暂不支持运行中审批'
              return <DropdownMenuItem key={option.value} data-mode={option.value}
                disabled={!props.canChangeMode || !supported} onSelect={() => onMode(option.value)}>
                <UiIcon icon={SemIcons[option.icon]} size="sm" />
                <span>{option.label}<small>{supported ? option.hint : reason}</small></span>
                {permission.value === option.value && <UiIcon icon={SemIcons.check} size="sm" />}
              </DropdownMenuItem>
            })}
            {!props.canChangeMode && <small>当前任务结束后可切换权限</small>}
          </DropdownMenuContent>
        </DropdownMenu>
        <Popover>
          <HintTooltip label={contextLabel} side="top">
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost" className="wc-usage" aria-label={contextLabel} aria-busy={compacting}>
                {percentage != null ? <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                  <circle cx="10" cy="10" r="7" opacity=".25" />
                  <circle cx="10" cy="10" r="7" transform="rotate(-90 10 10)" pathLength="100" strokeLinecap="round"
                    strokeDasharray={`${Math.min(100, Math.max(0, percentage))} 100`} />
                </svg> : <UiIcon icon={SemIcons.layers} size="sm" />}
                <span>{compacting ? '压缩中' : percentage != null ? `${percentage}%` : '上下文'}</span>
              </Button>
            </PopoverTrigger>
          </HintTooltip>
          <PopoverContent side="top" align="end" sideOffset={8} collisionPadding={10} className="wc-pop wc-context" aria-label="上下文组成">
            {props.contextPanel ?? (
              <>
                <strong>上下文用量</strong>
                <p>{props.windowSize ? `模型窗口为 ${props.windowSize.toLocaleString()} tokens。尚未收到本轮用量。` : '引擎尚未返回上下文用量。'}</p>
                {props.supportsCompact && <Button size="sm" type="button" variant="outline" disabled={!props.canCompact} onClick={props.onCompact}>
                  {compacting ? '正在压缩…' : '压缩上下文'}
                </Button>}
              </>
            )}
            <small>{!props.supportsCompact ? '当前引擎不支持手动压缩。' : compacting ? '正在整理上下文，请稍候。'
              : props.canCompact ? '压缩会精简引擎记忆，保留这里的聊天记录。' : '有可恢复的引擎会话且任务空闲时可以压缩。'}</small>
          </PopoverContent>
        </Popover>
        {props.modelPicker}
        <HintTooltip label={canStop || showRetry ? action : props.blockReason || props.engineStatusLabel || action} side="top"
          kbd={!canStop && !showRetry && !blocked ? shortcut : undefined}>
          <span className="wc-send-wrap">
            <Button className="wc-send" variant="default" size="icon-sm" type="button" aria-label={action}
              data-running={canStop ? 'true' : undefined}
              data-paused={showRetry ? 'true' : undefined}
              disabled={canStop ? stopping : showRetry ? retryDisabled : blocked}
              onClick={canStop ? props.onStop : showRetry ? props.onRetry : send}>
              <UiIcon icon={stopping || (!canStop && props.uploading) ? SemIcons.loading : canStop ? SemIcons.pause : showRetry ? SemIcons.play : SemIcons.arrowUp} size="md" />
            </Button>
          </span>
        </HintTooltip>
      </div>
    </div>
  )
}
