import { useCallback, useLayoutEffect, useRef } from 'react'
import {
  classes, domains, DOMAINS, policies, policyOptions, type BotSettingsTarget, type Category, type Domain,
} from '@/features/bots/agents/catalog'
import { useAgents } from '@/features/bots/agents/context'
import { TrackPresetSettings } from '@/features/bots/components/TrackPresets'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { statusOf } from '@/shared/lib/status'
import { Button } from '@/shared/ui/button'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { Switch } from '@/shared/ui/switch'
import { Textarea } from '@/shared/ui/textarea'
import { SettingsGroup, Row } from './SettingsParts'
import { BotModelSettings } from './BotModelSettings'
import '../styles/settings-bots.css'

type Props = { target: BotSettingsTarget; select: (next: BotSettingsTarget) => void }

function Overview({ select }: Pick<Props, 'select'>) {
  const { global, registry, specialists } = useAgents()
  return <>
    <SettingsGroup title="全局 Bot" badge="仅限 FengMotion 内"
      description="启用后，Bot 会在操作前征求同意。绿灯按项目和工具授权，可在 Bot 页收回。此处禁用只影响后续对话。">
      {(Object.keys(classes) as Category[]).map(key => <Row label={classes[key]} key={key}>
        <Switch aria-label={classes[key] + '权限'} checked={global[key] !== 'deny'}
          onCheckedChange={enabled => registry.setPolicy(key, enabled ? 'ask' : 'deny')} />
      </Row>)}
    </SettingsGroup>
    <SettingsGroup title="子 Bot 专员" badge="职责、权限与模型">
      {domains.map(domain => {
        const { icon, name, home } = DOMAINS[domain]
        const { policy } = specialists[domain]
        const status = statusOf(policy === 'allow' ? 'done' : policy === 'ask' ? 'waiting' : 'idle')
        return <Button key={domain} data-bot-target={domain} className="set-bot-link" variant="ghost" aria-label={name + '设置'}
          onClick={() => select({ domain })}>
          <UiIcon icon={SemIcons[icon]} size="sm" />
          {name}<small>{home}</small>
          <span><i className="fm-dot" data-s={status.s} />{policies[policy]}</span>
          <UiIcon icon={SemIcons.chevronRight} size="xs" />
        </Button>
      })}
    </SettingsGroup>
  </>
}

/** 一次编辑只记一条摘要。用 Esc 关闭设置也会提交尚未失焦的内容。 */
function Instruction({ domain }: { domain: Domain }) {
  const { registry, specialists } = useAgents()
  const draft = useRef<string | null>(null)
  const save = useCallback(() => {
    const value = draft.current?.trim()
    draft.current = null
    if (value !== undefined && value !== registry.read().specialists[domain].instruction) {
      registry.configure(domain, { instruction: value })
    }
  }, [domain, registry])
  useLayoutEffect(() => save, [save])
  const title = domain === 'studio' || domain === 'environment' ? '职责与做法' : '检查备注'
  const hint = domain === 'studio' ? '用于脚本、润色等文本委托。'
    : domain === 'environment' ? '用于勘景问答和按描述补采。' : '检查时显示这段备注，检查规则保持不变。'
  return <SettingsGroup title={title} badge={hint}>
    <div className="set-bot-note">
      <Textarea aria-label={title} rows={3} maxLength={2000} placeholder={DOMAINS[domain].job}
        defaultValue={specialists[domain].instruction} onChange={e => { draft.current = e.target.value }} onBlur={save} />
    </div>
  </SettingsGroup>
}

function Specialist({ domain, memberId }: { domain: Domain; memberId?: string }) {
  const { registry, specialists, scope } = useAgents()
  const { policy, harness, projects, greenProjects } = specialists[domain]
  const { name } = DOMAINS[domain]
  const delegate = domain === 'studio' || domain === 'environment'
  const linked = scope.projects.filter(p => projects.includes(p.id))
  const assignment = linked.length ? '已指派到' + linked.map(p => '「' + p.name + '」').join('、') : '请先在 Bot 页将专员指派给项目。'
  return <>
    <SettingsGroup title="协作权限">
      <Row label="操作权限" hint={domain === 'environment' ? '这组权限用于显式项目委托。对话中的挂载、刷新和补拍按工具授权，禁用会同时关闭这些工具。'
        : greenProjects.length ? '更改默认权限将收回已有的项目绿灯。'
        : delegate ? '未指派的项目仍需逐次审批。' : '启用后自动放行只读检查，选区与定位按此设置执行。'}>
        <SegmentedControl ariaLabel={name + '权限'} value={policy} options={policyOptions}
          onChange={value => { if (value !== policy) registry.configure(domain, { policy: value }) }} />
      </Row>
      {delegate && <Row label="允许工作台 Harness 调用" hint={policy === 'deny' ? '专员已禁用，调用权限暂停生效。' : assignment}>
        <Switch aria-label={'允许 Harness 调用' + name} checked={harness} disabled={policy === 'deny' && !harness}
          onCheckedChange={next => registry.configure(domain, { harness: next })} />
      </Row>}
      {greenProjects.map(id => <Row key={id} label={linked.find(p => p.id === id)?.name ?? '不可用的项目'} hint="仅此项目已开绿灯">
        <Button size="xs" variant="outline" onClick={() => registry.configure(domain, {
          greenProjects: greenProjects.filter(item => item !== id),
        })}>收回项目绿灯</Button>
      </Row>)}
    </SettingsGroup>
    <Instruction domain={domain} />
    {delegate && <BotModelSettings domain={domain} memberId={memberId} />}
    {domain === 'studio' && <SettingsGroup title="轨道委托">
      <Row label="默认方案" hint="各类轨道的执行成员、字幕行长与采用方式。"><TrackPresetSettings /></Row>
    </SettingsGroup>}
  </>
}

export function SettingsBotSection({ target, select }: Props) {
  const { issue } = useAgents()
  const { domain } = target
  return <section className="set-sec set-bots">
    {issue && <p role="alert">{issue}</p>}
    {domain === 'global' ? <Overview select={select} /> : <>
      <div className="set-bot-crumb">
        <Button size="sm" variant="ghost" onClick={() => select({ domain: 'global' })}>
          <UiIcon icon={SemIcons.back} size="sm" />全部 Bot
        </Button>
        <UiIcon icon={SemIcons.chevronRight} size="xs" />
        <strong>{DOMAINS[domain].name}</strong>
      </div>
      <Specialist key={domain} domain={domain} memberId={target.memberId} />
    </>}
  </section>
}
