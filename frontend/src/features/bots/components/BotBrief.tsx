import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { adoptedSources } from '../model/botModel'
import { BOT_TEMPLATES } from '../model/templates'
import type { Bot, BotsPageProps } from '../model/types'
import { identity, primaryField, type ComposerDraft } from '../model/team'
import { Assignment } from './Assignment'
import type { BotEngineView } from './useBotEngine'
import { BrandMark } from './BotParts'
import { fmtStamp } from './botFormat'

const direction: Record<string, string> = {
  构思故事: '构思故事，先理清主角、动机和转折，用分镜串起故事。',
  设计分镜: '设计分镜，逐镜安排景别、运镜、口播与时长。',
  优化脚本: '优化脚本，把主题栏中的原稿改成分镜，保留原意，重点改善节奏和衔接。',
}

const prompts: Record<string, { field: string; question: string; choices: string[] }> = {
  script: { field: 'style', question: '想让我先做哪一部分？', choices: ['构思故事', '设计分镜', '优化脚本'] },
  polish: { field: 'tone', question: '你希望这段口播听起来是什么感觉？', choices: ['朋友聊天', '轻声旁白', '简短有力'] },
  visual: { field: 'look', question: '画面想靠近哪种风格？', choices: ['自然纪实', '柔和胶片', '极简留白'] },
  subtitle: { field: 'maxChars', question: '每行字幕最多放多少字？', choices: ['10', '14', '16'] },
  review: { field: 'notes', question: '这次想让我重点看什么？', choices: ['故事逻辑', '剪辑节奏', '声音搭配'] },
}

export function BotBrief({ bot, project, draft, onDraft, sources, note, notice, engine, onEngine, disabled, running, block, onStart, focusKey, idPrefix = 'bt-' }: {
  bot: Bot
  project: BotsPageProps['projects'][number]
  draft: ComposerDraft
  onDraft: (value: ComposerDraft) => void
  sources: ReturnType<typeof adoptedSources>
  note?: string | null
  notice: ReactNode
  engine: BotEngineView
  onEngine: () => void
  disabled: boolean
  running: boolean
  block: string | null
  onStart: () => void
  focusKey: number
  idPrefix?: string
}) {
  const editor = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (focusKey) editor.current?.focus({ preventScroll: true })
  }, [focusKey])
  const primary = primaryField(bot)
  const rest = bot.inputs.filter((input) => input !== primary)
  const value = primary ? draft.values[primary.key] ?? '' : draft.text
  const change = (key: string, next: string) => onDraft({ ...draft, values: { ...draft.values, [key]: next } })
  const setValue = (next: string) => primary ? change(primary.key, next) : onDraft({ ...draft, text: next })
  const duration = bot.templateId === 'script' && rest.some((i) => i.key === 'duration') ? draft.values.duration : ''
  const script = bot.templateId === 'script' && primary?.key === 'topic'
  const template = BOT_TEMPLATES.find((t) => t.id === bot.templateId)
  const intro = draft.source ? '已带入' + draft.source.label + '，可以直接修改。'
    : script && bot.greeting === template?.greeting
      ? `一起为《${project.name}》${duration ? '写一支 ' + duration + '的短片' : '写一支短片'}吧。`
      : bot.greeting || bot.description || `一起做《${project.name}》的${bot.deliverable || '创作'}吧。`
  const prompt = prompts[bot.templateId ?? '']
  const offer = prompt && (bot.templateId === 'script' ? script : rest.some((i) => i.key === prompt.field)) ? prompt : null
  const optimizing = draft.intent === direction['优化脚本']
  const missing = rest.filter((i) => i.required && !draft.values[i.key]?.trim())
  const [expanded, setExpanded] = useState(() => missing.some((i) => !script || i.key !== 'duration'))
  const confirmation = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (draft.assigning) confirmation.current?.scrollIntoView({ block: 'nearest' })
  }, [draft.assigning, draft.source?.id])
  const choose = (field: string, choice: string) => {
    if (script) {
      const intent = draft.intent === direction[choice] ? undefined : direction[choice]
      const values = { ...draft.values }
      if (intent && !value.trim() && choice !== '优化脚本') values.topic = project.name
      if (intent && choice === '优化脚本' && value === project.name) values.topic = ''
      onDraft({ ...draft, intent, values, assigning: !!intent })
      editor.current?.focus({ preventScroll: true })
      return
    }
    const current = draft.values[field] || ''
    const active = current === choice
    const values = { ...draft.values, [field]: active ? '' : choice }
    onDraft({ ...draft, values, assigning: !active })
    editor.current?.focus({ preventScroll: true })
  }
  const summary = [draft.intent, primary && value.trim() && primary.label + ' · ' + value.trim(),
    ...rest.filter((i) => i.key !== 'duration' && draft.values[i.key])
      .map((i) => i.label + ' · ' + draft.values[i.key]), primary && draft.text].filter(Boolean).join(' · ')
  const insert = (key: string, text: string) => {
    const current = draft.values[key]
    change(key, current?.trim() ? current + '\n\n' + text : text)
    if (key === primary.key) editor.current?.focus()
  }
  const sourceMenu = (key: string) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="xs" className="bt-import" disabled={running}>
          选择引用内容<UiIcon icon={SemIcons.chevronDown} size="xs" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="fm-menu">
        {sources.map((s) => (
          <DropdownMenuItem key={s.id} className="fm-menu-item" onSelect={() => insert(key, s.text)}>
            {s.label} · 全文 · {fmtStamp(s.at)}
          </DropdownMenuItem>
        ))}
        {sources.map(({ id, label, voiceover, at }) => voiceover && (
          <DropdownMenuItem key={id} className="fm-menu-item" onSelect={() => insert(key, voiceover)}>
            {label} · 只取口播 · {fmtStamp(at)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const source = (primary?.kind === 'longtext' || optimizing) && !draft.source ? sources[0] : null
  const included = source && value.includes(source.voiceover || source.text)
  const compactSource = draft.assigning && !!value.trim()
  const settingsLabel = missing.length ? '补充' + missing.map((i) => i.label).join('、') : [duration, '更多要求'].filter(Boolean).join(' · ')
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    if (!disabled && !running) onStart()
  }

  return (
    <>
      <div className="bt-opening">
        <div className="bt-dialogue">
          <p className="bt-say">{intro}</p>
          {source && !compactSource && (
            <div className="bt-say bt-quote" data-included={included || undefined}>
              <b><UiIcon icon={SemIcons.fileText} size="sm" />{source.label} · {included ? '已带入输入框' : '已采用'}</b>
              {!included && <blockquote>{source.voiceover || source.text}</blockquote>}
              <div>
                {!included && (
                  <Button type="button" variant="outline" size="sm" disabled={running}
                          onClick={() => insert(primary.key, source.voiceover || source.text)}>
                    {value.trim() ? '追加' : '带入'}{source.voiceover ? '口播' : '全文'}
                  </Button>
                )}
                {sourceMenu(primary.key)}
              </div>
            </div>
          )}
          {script && !expanded && missing.some((i) => i.key === 'duration') && (
            <div className="bt-say bt-duration">
              <span>这条片子打算拍多长？</span>
              <div>
                {[15, 30, 60].map((seconds) => (
                  <Button type="button" key={seconds} variant="outline" size="sm" disabled={running}
                          onClick={() => change('duration', seconds + ' 秒')}>{seconds} 秒</Button>
                ))}
                <Button type="button" variant="ghost" size="sm" onClick={() => setExpanded(true)}>自定时长</Button>
              </div>
            </div>
          )}
          {offer && (script || !draft.values[offer.field] || offer.choices.includes(draft.values[offer.field])) && (
            <div className="bt-question" role="group" aria-label={offer.question}>
              <p className="bt-say">{offer.question}</p>
              <div className="bt-choices">
              {offer.choices.map((choice) => {
                const active = script ? draft.intent === direction[choice] : draft.values[offer.field] === choice
                return (
                  <Button type="button" key={choice} variant="ghost" className="bt-option" aria-pressed={active}
                          disabled={running} onClick={() => choose(offer.field, choice)}>
                    {choice}{offer.field === 'maxChars' && ' 字'}
                    {active && <UiIcon icon={SemIcons.check} size="xs" />}
                  </Button>
                )
              })}
              </div>
            </div>
          )}
          {note && <p className="bt-note">{note}</p>}
          {draft.assigning && (
            <div ref={confirmation} className="bt-confirmation">
              {value.trim() && <p className="bt-preview"><span><small>待发送</small>{value.replace(/\s+/g, ' ')}</span></p>}
              <Assignment bot={bot} project={project} draft={draft} disabled={disabled || running} summary={block || summary || (value.trim() ? '按上方内容制作' + bot.deliverable : '')}
                onAdjust={() => { setExpanded(true); editor.current?.focus() }}
                onCancel={() => onDraft({ ...draft, assigning: false })} onConfirm={onStart} />
            </div>
          )}
        </div>
      </div>
      <div className="bt-composer-zone">
        {notice}
        {bot.outputMode === 'draft' && <p className="bt-composer-hint" data-tone="warn">这个 Bot 会直接改项目的工作稿</p>}
        {primary && expanded && (
          <div className="bt-fields" id={idPrefix + 'details'}>
            {(draft.source || (source && compactSource)) && sources.length > 0 && sourceMenu(primary.key)}
            {rest.map((input) => {
              const id = idPrefix + 'field-' + input.key
              const common = {
                id, value: draft.values[input.key] ?? '', disabled: running, required: input.required, placeholder: input.placeholder,
              }
              return (
                <div key={input.key} className="bt-field-box" data-wide={input.kind === 'longtext' || undefined}>
                  <div className="bt-field-top">
                    <label htmlFor={id}>{input.label}{!input.required && <small>选填</small>}</label>
                    {input.kind === 'longtext' && sources.length > 0 && sourceMenu(input.key)}
                  </div>
                  {input.kind === 'longtext'
                    ? <Textarea {...common} rows={2} onChange={(e) => change(input.key, e.target.value)} />
                    : <Input {...common} onChange={(e) => change(input.key, e.target.value)} onKeyDown={onKey} />}
                </div>
              )
            })}
            <div className="bt-field-box" data-wide="">
              <label htmlFor={idPrefix + 'extra'}>补充要求<small>选填</small></label>
              <Textarea id={idPrefix + 'extra'} rows={2} value={draft.text} disabled={running} onChange={(e) => onDraft({ ...draft, text: e.target.value })} />
            </div>
          </div>
        )}
        <div className="bt-brief-tools">
          {primary && (
            <Button type="button" variant="ghost" size="xs" className="bt-settings" aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}>
              <UiIcon icon={SemIcons.sliders} size="xs" />
              {expanded ? '收起要求' : settingsLabel}
            </Button>
          )}
          <Button type="button" variant="ghost" size="xs" className="bt-engine" onClick={onEngine} aria-label="更改引擎、模型或输出方式">
            <BrandMark harness={engine.harness} />
            <span>
              {engine.followsGlobal ? '跟随 · ' : '固定 · '}
              {engine.modelInvalid
                ? `${engine.modelLabel}（需重选）`
                : [engine.harness?.short, engine.modelLabel, engine.effortLabel].filter(Boolean).join(' · ') || '选择引擎'}
            </span>
            <UiIcon icon={SemIcons.chevronDown} size="xs" />
          </Button>
        </div>
        <div className="bt-entry">
          {primary && (
            <HintTooltip label={script && !optimizing && !value ? '用项目名作为主题' : '补充任务要求'} side="top">
              <Button type="button" variant="ghost" size="icon-sm" className="bt-use-title" aria-label={script && !optimizing && !value ? '用项目名作为主题' : '补充任务要求'}
                    onClick={() => { if (script && !optimizing && !value) setValue(project.name); else setExpanded(!expanded); editor.current?.focus() }}>
                <UiIcon icon={SemIcons.plus} size="sm" />
              </Button>
            </HintTooltip>
          )}
          <Textarea ref={editor} id={idPrefix + 'main'} rows={1} value={value} disabled={running}
                    aria-label={primary?.label || '消息'} required={primary?.required}
                    placeholder={script ? optimizing ? '粘贴想优化的原稿…' : `和${identity(bot).name}说说你想拍什么…` : primary?.placeholder || (primary ? primary.label + '…' : '说说你的想法…')}
                    onChange={(e) => setValue(e.target.value)} onKeyDown={onKey} />
          <Button type="button" variant="ghost" size="sm" className="bt-assign" disabled={running} aria-pressed={!!draft.assigning}
                  onClick={() => { onDraft({ ...draft, assigning: !draft.assigning }); editor.current?.focus({ preventScroll: true }) }}>
            <UiIcon icon={SemIcons.checkSquare} size="sm" />分配任务
          </Button>
          <HintTooltip label={block ?? (draft.assigning ? '确认分配并发送' : '发送')} side="top">
            <Button type="button" size="icon-sm" className="bt-send" aria-label={running ? '正在发送' : draft.assigning ? '确认分配并发送' : '发送'}
                    disabled={disabled || running} onClick={onStart}>
              <UiIcon icon={running ? SemIcons.loading : SemIcons.arrowUp} size="sm" className={running ? 'animate-spin' : undefined} />
            </Button>
          </HintTooltip>
        </div>
      </div>
    </>
  )
}
