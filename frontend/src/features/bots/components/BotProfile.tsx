import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { TrialPanel } from './StudioTools'
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Switch } from '@/shared/ui/switch'
import { RadioGroup, RadioGroupItem } from '@/shared/ui/radio-group'
import { ToggleGroup, ToggleGroupItem } from '@/shared/ui/toggle-group'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { HintTooltip } from '@/shared/ui/tooltip'
import { MenuSelect, type MenuOption } from '@/shared/components/MenuSelect'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import {
  AVAILABILITY_LABEL,
  availabilityOf,
  ensureModelOptions,
  matchHarness,
  modelsOf,
  refreshHarness,
  refreshHarnesses,
  type HarnessProbe,
} from '@/features/harness/hooks/useHarnesses'
import {
  formatEffortLabel,
  isHarnessPlaceholder,
  isSameHarnessId,
  mergeHarnessesForDisplay,
} from '@/features/harness/model/harnesses'
import { refreshSkills, useEnabledSkills, useSkillsLoadError } from '@/features/skills/model/skillChoice'
import { BOT_KEY_PATTERN, referencedKeys, renderBrief, type BotValidationIssue } from '../model/botModel'
import { BOT_STAGE_LABEL, type Bot, type BotInput, type BotStage } from '../model/types'
import { roleTitle, type CrewRole } from '../model/projectTasks'
import { identity } from '../model/team'
import { MemberFace, BrandMark, ProfileField, ProfileGroup } from './BotParts'
import { BOT_ICONS, TONE_LABELS, botIcon } from './botFormat'
import type { BotEngineView } from './useBotEngine'

const FOLLOW = '__follow__'
const DEFAULT_MODEL = '__default__'

function inputRowError(inputs: BotInput[], index: number) {
  const input = inputs[index]
  if (!input.label.trim()) return '请写一个显示名'
  if (!BOT_KEY_PATTERN.test(input.key)) return '变量名不合法（在「高级」里修改）'
  if (inputs.findIndex((x) => x.key === input.key) !== index) return '变量名重复（在「高级」里修改）'
  return null
}

function nextKey(inputs: BotInput[]) {
  let n = inputs.length + 1
  while (inputs.some((i) => i.key === `input_${n}`)) n++
  return `input_${n}`
}

export type ProfileSection = 'who' | 'asks' | 'how' | 'advanced'

/**
 * 右栏编辑页：用白话分组编辑 Bot，改动即时保存到本机。
 * 变量 key 与指令模板只出现在默认折叠的「高级」里。
 */
export function BotProfile({ connections, onBack, onClose, focus, bot, issues, saveError, probe, engine, values, extra, onPatch, onDuplicate, onDelete }: {
  connections?: React.ReactNode
  onBack: () => void
  onClose: () => void
  /** 打开时滚动到的分组 */
  focus: ProfileSection | null
  bot: Bot
  issues: BotValidationIssue[]
  saveError: string | null
  probe: HarnessProbe
  engine: BotEngineView
  values: Record<string, string>
  extra: string
  onPatch: (patch: Partial<Bot>) => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  const [advanced, setAdvanced] = useState(focus === 'advanced')
  const [preview, setPreview] = useState(false)
  const modesRef = useSlidingIndicator({ activeKey: bot.outputMode, selector: '.bt-mode[data-on]' })
  const instructionRef = useRef<HTMLTextAreaElement>(null)
  const skills = useEnabledSkills()
  const skillsError = useSkillsLoadError()

  const refs = useMemo(() => referencedKeys(bot.instruction), [bot.instruction])
  const declared = new Set(bot.inputs.map((i) => i.key))
  const unused = bot.inputs.filter((i) => i.key && !refs.includes(i.key)).map((i) => i.label || i.key)
  const undeclared = refs.filter((k) => !declared.has(k))
  const nameIssue = issues.find((i) => i.field === 'name')?.message
  const instructionIssue = issues.find((i) => i.field === 'instruction')?.message

  const setInput = (index: number, patch: Partial<BotInput>) =>
    onPatch({ inputs: bot.inputs.map((input, i) => (i === index ? { ...input, ...patch } : input)) })

  const insertKey = (key: string) => {
    const el = instructionRef.current
    const token = `{{${key}}}`
    const start = el?.selectionStart ?? bot.instruction.length
    const end = el?.selectionEnd ?? bot.instruction.length
    onPatch({ instruction: bot.instruction.slice(0, start) + token + bot.instruction.slice(end) })
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + token.length, start + token.length) })
  }

  /* 引擎 / 模型 / 思考强度：全部来自后端探测，支持未知品牌，固定模型失效保留原值不静默替换 */
  const displayHarnesses = useMemo(() => mergeHarnessesForDisplay(probe.harnesses), [probe.harnesses])
  const engineOptions: MenuOption[] = [
    { value: FOLLOW, label: '跟随当前选择' },
    ...displayHarnesses.map((h) => {
      const desc = matchHarness(probe.harnesses, h.id)
      const targetId = desc?.id ?? h.id
      const a = availabilityOf(probe, targetId)
      const isCurrent = bot.engine ? isSameHarnessId(bot.engine.harness, targetId) : false
      return {
        value: targetId,
        label: a.state === 'available' ? h.name : `${h.name}（${AVAILABILITY_LABEL[a.state]}）`,
        disabled: !!h.placeholderNote || (a.state !== 'available' && !isCurrent),
        title: a.note ?? undefined,
        group: '固定引擎',
      }
    }),
  ]
  const prefix = useId()
  const fixedHarnessId = bot.engine ? (matchHarness(probe.harnesses, bot.engine.harness)?.id ?? bot.engine.harness) : null
  const catalog = fixedHarnessId ? modelsOf(probe, fixedHarnessId) : null
  const fixedModelInvalid = Boolean(bot.engine?.model && engine.modelInvalid)
  const modelOptions: MenuOption[] = [
    { value: DEFAULT_MODEL, label: '引擎默认模型' },
    ...(fixedModelInvalid && bot.engine?.model
      ? [{ value: bot.engine.model, label: `${bot.engine.model}（已失效，请重选）`, disabled: true }]
      : []),
    ...(catalog?.source === 'server' ? catalog.models.map((m) => ({ value: m.id, label: m.label || m.id })) : []),
  ]
  const modelHint = !catalog ? '跟随当前选择时，模型与思考强度同步跟随全局'
    : fixedModelInvalid ? (engine.modelInvalidReason ?? `已固定的模型 ${bot.engine?.model} 不在当前目录中，请重新选择`)
    : probe.listState === 'loading' || catalog.state === 'loading' ? '正在读取模型目录…'
    : catalog.source === 'none' ? '这个引擎没有可用模型'
    : catalog.source === 'unknown' ? '读不到模型目录，暂时只能用默认模型'
    : undefined
  const fixedEfforts = bot.engine && !fixedModelInvalid ? engine.resolved.availableEfforts : []
  const hasDefaultEffort = fixedEfforts.some((item) => item.toLowerCase() === 'default')
  const effortOptions: MenuOption[] = fixedEfforts.length > 0
    ? [
        ...(hasDefaultEffort ? [] : [{ value: '__default__', label: '引擎默认' }]),
        ...fixedEfforts.map((id) => ({ value: id, label: formatEffortLabel(id) })),
      ]
    : []
  const skillOptions: MenuOption[] = [
    { value: 'auto', label: '自动（沿用项目已选）' },
    { value: 'none', label: '不用技能' },
    ...(skills ?? []).map((s) => ({ value: s.id, label: s.name, group: '已启用技能', title: s.description || undefined })),
  ]
  if (bot.skill !== 'auto' && bot.skill !== 'none' && skills && !skills.some((s) => s.id === bot.skill)) {
    skillOptions.push({ value: bot.skill, label: '已停用或已删除的技能', disabled: true, group: '已启用技能' })
  }

  const scrollTo = useCallback((el: HTMLDivElement | null) => {
    if (!el || !focus) return
    requestAnimationFrame(() => el.querySelector(`[data-section="${focus}"]`)?.scrollIntoView({ block: 'start' }))
  }, [focus])

  return (
    <>
      <div className="bt-sheet-head">
        <Button type="button" variant="ghost" size="icon-sm" aria-label="返回角色资料" onClick={onBack}>
          <UiIcon icon={SemIcons.chevronLeft} size="sm" />
        </Button>
        <MemberFace bot={bot} size={40} />
        <div className="bt-sheet-title">
          <h2>{identity(bot).title}</h2>
          <p>{BOT_STAGE_LABEL[bot.stage]} · {bot.deliverable || '未定交付物'}</p>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="收起资料卡" onClick={onClose}>
          <UiIcon icon={SemIcons.close} size="sm" />
        </Button>
      </div>
      <nav className="bt-profile-tabs" aria-label="配置分区" onClick={e => {
        const target = (e.target as HTMLElement).closest<HTMLElement>('[data-to]')?.dataset.to
        if (target) e.currentTarget.nextElementSibling?.querySelector<HTMLElement>('[data-section="' + target + '"]')?.scrollIntoView({ block: 'start' })
      }}>
        <Button variant="ghost" size="xs" data-to="who">人设</Button>
        <Button variant="ghost" size="xs" data-to="how">模型</Button>
        {connections && <Button variant="ghost" size="xs" data-to="links">连接与技能</Button>}
        <Button variant="ghost" size="xs" data-to="trial">快速试跑</Button>
      </nav>
      <div className="bt-sheet-body" ref={scrollTo}>
        <div data-section="who">
          <ProfileGroup title="它是谁">
            <ProfileField label="头像">
              <div className="bt-face-pick">
                <ToggleGroup type="single" className="bt-icons" aria-label="头像图标" value={bot.icon}
                             onValueChange={(v) => { if (v) onPatch({ icon: v as Bot['icon'] }) }}>
                  {BOT_ICONS.map((i) => (
                    <ToggleGroupItem key={i.key} value={i.key} aria-label={i.label} className="bt-icon-opt">
                      <UiIcon icon={botIcon(i.key)} size="sm" />
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <RadioGroup className="bt-tones" aria-label="色标" value={String(bot.tone)}
                            onValueChange={(v) => onPatch({ tone: Number(v) })}>
                  {TONE_LABELS.map((label, tone) => (
                    <RadioGroupItem key={label} value={String(tone)} aria-label={label} className="bt-tone fm-project-tone" data-tone={tone} />
                  ))}
                </RadioGroup>
              </div>
            </ProfileField>
            <ProfileField label="名字" htmlFor={prefix + 'bt-p-name'} hint={nameIssue}>
              <Input id={prefix + 'bt-p-name'} className="bt-field" maxLength={40} value={bot.name ? identity(bot).name : ''}
                     aria-invalid={!!nameIssue || undefined} onChange={(e) => onPatch({ name: e.target.value })} />
            </ProfileField>
            <ProfileField label="一句话用途" htmlFor={prefix + 'bt-p-desc'}>
              <Input id={prefix + 'bt-p-desc'} className="bt-field" maxLength={60} value={bot.description}
                     placeholder="例如：把选题写成 60 秒口播脚本" onChange={(e) => onPatch({ description: e.target.value })} />
            </ProfileField>
            <ProfileField label="负责环节" hint="用于安排项目分工">
              <SegmentedControl className="bt-seg bt-stage-seg" ariaLabel="负责环节" value={bot.stage}
                                options={(Object.keys(BOT_STAGE_LABEL) as BotStage[]).map((k) => ({ value: k, label: BOT_STAGE_LABEL[k] }))}
                                onChange={(stage) => onPatch({ stage })} />
            </ProfileField>
            <ProfileField label="交付物名称" htmlFor={prefix + 'bt-p-deliv'} hint="采用到项目时，作为项目方案里这一节的小标题">
              <Input id={prefix + 'bt-p-deliv'} className="bt-field" maxLength={20} value={bot.deliverable}
                     placeholder="例如：分镜脚本" onChange={(e) => onPatch({ deliverable: e.target.value })} />
            </ProfileField>
            <ProfileField label="开场白" htmlFor={prefix + 'bt-p-greet'} hint="对话的第一句，用它的口吻说">
              <Textarea id={prefix + 'bt-p-greet'} className="bt-field" rows={2} value={bot.greeting}
                        onChange={(e) => onPatch({ greeting: e.target.value })} />
            </ProfileField>
          </ProfileGroup>
        </div>
        <div data-section="asks">
          <ProfileGroup title="它会问你要什么" hint={<span className="num">{bot.inputs.length} 项</span>}>
            {bot.inputs.length === 0 && <p className="bt-pg-empty">它不需要你先填什么，直接聊就行。</p>}
            {bot.inputs.map((input, index) => {
              const err = inputRowError(bot.inputs, index)
              return (
                <div className="bt-ask" key={index}>
                  <div className="bt-ask-row">
                    <Input className="bt-field" value={input.label} aria-label={`第 ${index + 1} 项的显示名`}
                           placeholder="比如：主题" aria-invalid={(!!err && !input.label.trim()) || undefined}
                           onChange={(e) => setInput(index, { label: e.target.value })} />
                    <SegmentedControl className="bt-seg" ariaLabel={`第 ${index + 1} 项的长短`} value={input.kind}
                                      options={[{ value: 'text', label: '一行' }, { value: 'longtext', label: '多行' }]}
                                      onChange={(kind) => setInput(index, { kind })} />
                    <label className="bt-ask-req">
                      <Switch checked={input.required} onCheckedChange={(required) => setInput(index, { required })}
                              aria-label={`第 ${index + 1} 项必填`} />
                      <span>必填</span>
                    </label>
                    <HintTooltip label="删掉这一项" side="top">
                      <Button type="button" variant="ghost" size="icon-sm" className="bt-icon-btn"
                              aria-label={`删除 ${input.label || `第 ${index + 1} 项`}`}
                              onClick={() => onPatch({ inputs: bot.inputs.filter((_, i) => i !== index) })}>
                        <UiIcon icon={SemIcons.trash} size="sm" />
                      </Button>
                    </HintTooltip>
                  </div>
                  {err && <p className="bt-err" role="alert">{err}</p>}
                </div>
              )
            })}
            <div className="bt-pg-foot">
              <Button type="button" variant="ghost" size="sm" className="bt-add"
                      onClick={() => onPatch({ inputs: [...bot.inputs, { key: nextKey(bot.inputs), label: '', kind: 'text', required: false }] })}>
                <UiIcon icon={SemIcons.plus} size="xs" />加一项
              </Button>
            </div>
          </ProfileGroup>
        </div>
        <div data-section="how">
          <ProfileGroup title="它怎么做">
            {!bot.templateId && <ProfileField label="轨道专长" hint="在所有项目中可连接。轨道任务只执行所选专长允许的操作。">
              <MenuSelect field label="" ariaLabel="轨道专长" value={bot.trackRole ?? 'polish'}
                options={(['polish', 'script', 'subtitle', 'visual', 'review'] as const).map(role => ({ value: role, label: roleTitle(role) }))}
                onChange={role => onPatch({ trackRole: role as CrewRole })} />
            </ProfileField>}
            {bot.templateId === 'environment' ? <p>只读勘景 · 仅整理环境索引与实拍资产</p> : <>
            <RadioGroup ref={modesRef} className="bt-modes fm-slide" aria-label="输出方式" value={bot.outputMode}
                        onValueChange={(v) => onPatch({ outputMode: v as Bot['outputMode'] })}>
              <span className="fm-slide-thumb" aria-hidden="true" />
              <label className="bt-mode" data-on={bot.outputMode === 'ask' || undefined} data-disabled={!engine.readOnlyPlan || undefined}>
                <RadioGroupItem value="ask" disabled={!engine.readOnlyPlan && bot.outputMode !== 'ask'} />
                <span>
                  <b>只回答，不改工程{engine.readOnlyPlan ? <small>推荐</small> : <small>当前引擎不支持</small>}</b>
                  <em>{engine.readOnlyPlan ? '结果以消息回到对话里，项目文件不变。' : (engine.readOnlyPlanReason ?? '当前引擎暂不支持只读模式（ask），请改用「直接改工作稿」或切换其他引擎。')}</em>
                </span>
              </label>
              <label className="bt-mode" data-on={bot.outputMode === 'draft' || undefined} data-tone="warn">
                <RadioGroupItem value="draft" />
                <span><b>直接改工作稿</b><em>会修改目标项目的工作稿，不会出片。发送前确认选对了项目。</em></span>
              </label>
            </RadioGroup>
            <ProfileField label="技能" inline hint={skillsError ? `读取失败：${skillsError}` : skills === null ? '正在读取…' : undefined}>
              <span className="bt-ctl">
                <MenuSelect field label="" ariaLabel="技能" align="end" className="bt-select" value={bot.skill}
                            options={skillOptions} onChange={(v) => onPatch({ skill: v })} />
                {skillsError && <Button type="button" variant="ghost" size="xs" className="bt-quiet-btn" onClick={() => void refreshSkills()}>重试</Button>}
              </span>
            </ProfileField>
            </>}
            <ProfileField label="引擎" inline hint={probe.listState === 'loading' ? '检测中…' : engine.state !== 'available' ? (engine.note ?? AVAILABILITY_LABEL[engine.state]) : (bot.engine ? '固定模型模式' : '跟随当前选择')}>
              <span className="bt-ctl">
                <BrandMark harness={engine.harness} />
                <MenuSelect field label="" ariaLabel="引擎" align="end" className="bt-select"
                            value={fixedHarnessId ?? FOLLOW} options={engineOptions}
                            onChange={(v) => {
                              if (v === FOLLOW) { onPatch({ engine: null }); return }
                              const models = modelsOf(probe, v).models
                              const chosen = models.find((m) => m.default) ?? models[0]
                              onPatch({ engine: { harness: v, model: chosen?.id, reasoningEffort: undefined } })
                              if (chosen?.id) void ensureModelOptions(v, chosen.id)
                            }} />
              </span>
            </ProfileField>
            {!isHarnessPlaceholder(fixedHarnessId) && (probe.listState === 'failed' || probe.listState === 'not_implemented' || probe.stale || engine.state !== 'available') && (
              <div className="bt-pf-aside">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="bt-quiet-btn"
                  onClick={() => void (fixedHarnessId ? refreshHarness(fixedHarnessId) : refreshHarnesses(true))}
                >
                  重新检测引擎
                </Button>
              </div>
            )}
            <ProfileField label="模型" inline hint={modelHint}>
              <MenuSelect field label="" ariaLabel="模型" align="end" className="bt-select"
                          disabled={!catalog || catalog.source !== 'server'}
                          value={bot.engine?.model ?? DEFAULT_MODEL} placeholder={bot.engine?.model ?? '引擎默认模型'}
                          options={modelOptions}
                          onChange={(v) => {
                            if (!bot.engine || !fixedHarnessId) return
                            const nextModel = v === DEFAULT_MODEL ? undefined : v
                            const target = nextModel ? catalog?.models.find((m) => m.id === nextModel) : undefined
                            const nextEffort = bot.engine.reasoningEffort && target?.reasoningEfforts?.includes(bot.engine.reasoningEffort)
                              ? bot.engine.reasoningEffort
                              : undefined
                            onPatch({ engine: { harness: fixedHarnessId, model: nextModel, reasoningEffort: nextEffort } })
                            if (nextModel) void ensureModelOptions(fixedHarnessId, nextModel)
                          }} />
            </ProfileField>
            {bot.engine && !fixedModelInvalid && (
              engine.resolved.isAcp && engine.resolved.optionState === 'loading' ? (
                <ProfileField label="思考强度" inline hint="正在读取该模型的真实强度选项…">
                  <span className="bt-readonly">读取中…</span>
                </ProfileField>
              ) : engine.resolved.isAcp && engine.resolved.optionState === 'failed' ? (
                <ProfileField label="思考强度" inline hint={engine.resolved.optionError ?? '读取失败'}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="bt-quiet-btn"
                    onClick={() => fixedHarnessId && engine.resolved.modelId && void ensureModelOptions(fixedHarnessId, engine.resolved.modelId, { force: true })}
                  >
                    重试读取
                  </Button>
                </ProfileField>
              ) : effortOptions.length > 0 ? (
                <ProfileField label="思考强度" inline hint="按当前固定模型支持的真实档位选择">
                  <MenuSelect
                    field
                    label=""
                    ariaLabel="思考强度"
                    align="end"
                    className="bt-select"
                    value={engine.resolved.effectiveEffort ?? '__default__'}
                    options={effortOptions}
                    onChange={(v) => bot.engine && fixedHarnessId && onPatch({
                      engine: { ...bot.engine, harness: fixedHarnessId, reasoningEffort: v === '__default__' ? undefined : v },
                    })}
                  />
                </ProfileField>
              ) : null
            )}
          </ProfileGroup>
        </div>
        {connections}
        <div data-section="advanced" className="bt-advanced">
          <Button type="button" variant="ghost" size="sm" className="bt-adv-toggle" aria-expanded={advanced}
                  onClick={() => setAdvanced(!advanced)}>
            <UiIcon icon={advanced ? SemIcons.chevronDown : SemIcons.chevronRight} size="xs" />高级
            {(instructionIssue || undeclared.length > 0 || issues.some((i) => i.field === 'inputs')) && (
              <span className="bt-adv-flag"><i className="fm-dot" data-s="waiting" aria-hidden="true" />有问题要处理</span>
            )}
          </Button>
          {advanced && (
            <ProfileGroup title="变量与指令" hint="指令里用 {{变量名}} 引用上面的每一项">
              {bot.inputs.length > 0 && (
                <div className="bt-keys">
                  {bot.inputs.map((input, index) => {
                    const bad = !BOT_KEY_PATTERN.test(input.key) || bot.inputs.findIndex((x) => x.key === input.key) !== index
                    return (
                      <label key={index} className="bt-key">
                        <span>{input.label || `第 ${index + 1} 项`}</span>
                        <Input className="bt-field bt-mono" value={input.key} spellCheck={false} aria-invalid={bad || undefined}
                               onChange={(e) => setInput(index, { key: e.target.value.trim() })} />
                        <Button type="button" variant="ghost" size="xs" className="bt-quiet-btn" disabled={bad}
                                onClick={() => insertKey(input.key)}>插入</Button>
                      </label>
                    )
                  })}
                </div>
              )}
              <div className="bt-instr">
                <Textarea ref={instructionRef} rows={10} className="bt-field bt-mono bt-instr-area" aria-label="指令模板"
                          value={bot.instruction} spellCheck={false} aria-invalid={!!instructionIssue || undefined}
                          onChange={(e) => onPatch({ instruction: e.target.value })} />
                <div className="bt-instr-check" role="status">
                  {instructionIssue && <span className="bt-err">{instructionIssue}</span>}
                  {undeclared.length > 0 && <span className="bt-err">引用了没声明的变量：{undeclared.map((k) => `{{${k}}}`).join('、')}</span>}
                  {unused.length > 0 && <span className="bt-warn">这几项没有被指令用到：{unused.join('、')}</span>}
                  {!instructionIssue && undeclared.length === 0 && unused.length === 0 && <span className="bt-ok">变量都对得上</span>}
                </div>
                <Button type="button" variant="ghost" size="xs" className="bt-fold" aria-expanded={preview} onClick={() => setPreview(!preview)}>
                  预览实际发送内容<UiIcon icon={preview ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
                </Button>
                {preview && <pre className="bt-mono bt-prompt">{renderBrief(bot, values, extra).trim() || '（指令为空）'}</pre>}
              </div>
            </ProfileGroup>
          )}
        </div>
        <TrialPanel key={bot.id} bot={bot} />
      </div>
      <footer className="bt-sheet-foot">
        <span className="bt-saved" data-error={saveError ? '' : undefined} role="status">
          {saveError ? <><UiIcon icon={SemIcons.warning} size="xs" />{saveError}</> : '全局配置 · 跨项目共用'}
        </span>
        <Button type="button" variant="ghost" size="sm" className="bt-quiet-btn" disabled={bot.templateId === 'architect' || bot.templateId === 'environment'} onClick={onDuplicate}>
          <UiIcon icon={SemIcons.copy} size="xs" />复制
        </Button>
        {(!bot.templateId || bot.copyOfTemplate) && <Button type="button" variant="ghost" size="sm" className="bt-quiet-btn" data-danger="" onClick={onDelete}>
          <UiIcon icon={SemIcons.trash} size="xs" />删除成员…
        </Button>}
      </footer>
    </>
  )
}
