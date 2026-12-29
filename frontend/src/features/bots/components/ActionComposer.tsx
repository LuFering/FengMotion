import { useRef, useState, type ReactNode } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import { classes, policyOptions as options, type Category, type Command, type Project } from '../agents/catalog'
import { parseCommand } from '../agents/commands'
import { useAgents } from '../agents/context'


const modes = [
  { value: 'command', label: '全局 Bot' },
  { value: 'draft', label: '预填导演草稿' },
  { value: 'start', label: '交给导演制作' },
] as const
type Mode = typeof modes[number]['value']

function Permissions() {
  const { global, registry } = useAgents()
  return <Popover>
    <PopoverTrigger asChild><Button size="sm" variant="ghost">
      <UiIcon icon={SemIcons.shield} size="sm" />操作权限
    </Button></PopoverTrigger>
    <PopoverContent className="agent-permissions" align="end" collisionPadding={16} aria-label="全局 Bot 操作权限">
      <strong>全局 Bot · 仅限 FengMotion 内</strong>
      {(Object.keys(classes) as Category[]).map(key => <div className="agent-policy" key={key}>
        {classes[key]}
        <SegmentedControl ariaLabel={classes[key] + '权限'} options={options} value={global[key]}
          onChange={value => registry.setPolicy(key, value)} />
      </div>)}
      <p>扩大专员授权时，仍会单独向你确认。</p>
    </PopoverContent>
  </Popover>
}

export function ActionComposer({ project, picker }: { project?: Project; picker: ReactNode }) {
  const { registry, active, scope, issue } = useAgents()
  const [text, edit] = useState('')
  const [error, report] = useState('')
  const [mode, choose] = useState<Mode>('command')
  const field = useRef<HTMLTextAreaElement>(null)
  const draft = (mode: Mode, prefix = '') => {
    choose(mode)
    report('')
    if (prefix) edit(old => old.startsWith(prefix) ? old : prefix + old)
    field.current?.focus()
  }
  const submit = async () => {
    if (!text.trim() || active) return
    if (project?.id !== scope.projectId) { report('请重新选择协作项目。'); return }
    const action: Command | string = mode === 'command' ? parseCommand(text, scope) : project
      ? { kind: mode, text, projectId: project.id } : '请先选择项目。'
    if (typeof action === 'string') { report(action); return }
    report('')
    const previous = registry.read().history[0]?.id
    try { await registry.dispatch(action); edit('') }
    catch (e) {
      if (registry.read().history[0]?.id === previous) report(e instanceof Error ? e.message : '未能执行。')
    }
  }
  return <>
    <div className="agent-greeting">
      <span className="agent-mark" aria-hidden="true"><EyeTracker size={48} shape="Ball" eyeScale={1.69}
        follow={28} bounce={24} eyes={active ? 'Squares' : 'Slant'} interactive={false} within=".agent-space" /></span>
      <h1>{mode === 'command' ? '今天想一起做什么？' : mode === 'draft' ? '先把想法写进草稿' : '给导演一个创作方向'}</h1>
    </div>
    <div className="agent-composer">
      <Textarea aria-label="协作要求" ref={field} maxLength={20000} value={text} disabled={!!active}
        placeholder={mode === 'command' ? '试试「新建项目 春日」或「打开素材整理」' :
          mode === 'draft' ? '写下要求，追加到所选项目的导演输入框…' : '描述要制作的视频，将在这个项目的新会话中发起制作…'}
        onChange={e => { edit(e.target.value); report('') }}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() }
        }} />
      <div className="agent-tools">
        <MenuSelect ariaLabel="交给谁" label="" quiet icon={<UiIcon icon={mode === 'command' ? SemIcons.bot : SemIcons.creation} size="sm" />}
          value={mode} options={modes.map(m => ({ ...m, disabled: !project && m.value !== 'command' }))}
          onChange={value => draft(value as Mode)} />
        {picker}
        <div className="agent-spacer" />
        <Permissions />
        <HintTooltip label="发送" kbd="Enter"><Button size="icon" aria-label="发送协作要求" className="agent-go"
          disabled={!text.trim() || !!active} onClick={() => void submit()}><UiIcon icon={SemIcons.arrowUp} size="md" /></Button></HintTooltip>
      </div>
    </div>
    {(issue || error) && <p role="alert">{issue || error}</p>}
    <div className="agent-suggestions">
      <Button variant="ghost" size="sm" onClick={() => draft('command', '新建项目 ')}><UiIcon icon={SemIcons.plus} size="sm" />新建项目</Button>
      {project && <Button variant="ghost" size="sm" onClick={() => draft('draft')}><UiIcon icon={SemIcons.edit} size="sm" />预填导演草稿</Button>}
      {project && <Button variant="ghost" size="sm" onClick={() => draft('start')}><UiIcon icon={SemIcons.creation} size="sm" />发起制作</Button>}
      <Button variant="ghost" size="sm" onClick={() => void registry.dispatch({ kind: 'visit', domain: 'workflow' }).catch(e => report(e.message))}><UiIcon icon={SemIcons.workflow} size="sm" />前往流程检查</Button>
    </div>
  </>
}
