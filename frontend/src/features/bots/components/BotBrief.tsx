import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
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

const invitations: Record<string, string> = {
  script: '给我一个想法，我来安排分镜、旁白和节奏。',
  visual: '我能帮工作台找回缺失的素材，也可以和你一起定画面风格。',
  review: '我能帮工作台试渲和修复工程入口，也可以给你的脚本提建议。',
  subtitle: '我能给项目里的字幕断行，也可以帮你整理一段文稿。',
  polish: '把原稿交给我，我来把它改成顺口的旁白。',
}

const prompts: Record<string, { field: string; question: string; choices: string[] }> = {
  script: { field: 'style', question: '想让我先做哪一部分？', choices: ['构思故事', '设计分镜', '优化脚本'] },
  polish: { field: 'tone', question: '你希望这段口播听起来是什么感觉？', choices: ['朋友聊天', '轻声旁白', '简短有力'] },
  visual: { field: 'look', question: '画面想靠近哪种风格？', choices: ['自然纪实', '柔和胶片', '极简留白'] },
  subtitle: { field: 'maxChars', question: '每行字幕最多放多少字？', choices: ['10', '14', '16'] },
  review: { field: 'notes', question: '这次想让我重点看什么？', choices: ['故事逻辑', '剪辑节奏', '声音搭配'] },
}

export function BotBrief({ bot, project, draft, onDraft, sources, note, notice, engine, onEngine, disabled, running, block, onStart, focusKey, recent, delegated, idPrefix = 'bt-' }: {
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
  recent?: ReactNode
  delegated?: boolean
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
  const intro = bot.greeting === template?.greeting && template
    ? invitations[template.id] ?? template.greeting
    : bot.greeting || bot.description || identity(bot).specialty
  const prompt = prompts[bot.templateId ?? '']
  const offer = prompt && (bot.templateId === 'script' ? script : rest.some((i) => i.key === prompt.field)) ? prompt : null
  const optimizing = draft.intent === direction['优化脚本']
  const missing = rest.filter((i) => i.required && !draft.values[i.key]?.trim())
  const [expanded, setExpanded] = useState(() => missing.some((i) => !script || i.key !== 'duration'))
  const confirmation = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (draft.assigning || expanded) confirmation.current?.scrollIntoView({ block: 'nearest' })
  }, [draft.assigning, draft.source?.id, expanded])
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
  const imported = value.trim() && sources.find((s) => (s.voiceover && value.includes(s.voiceover)) || (s.text && value.includes(s.text)))
  const sourceLabel = imported ? '引用' + imported.label : script && value === project.name ? '项目名称' : undefined
  const manualNote = bot.templateId === 'subtitle' ? '在这里粘贴文稿可调整断行，修改视频字幕请在工作台发起。'
    : bot.templateId === 'review' ? '在这里可审阅脚本，试渲检查请在工作台发起。'
    : bot.templateId === 'visual' ? '在这里可讨论画面风格，修复素材请在工作台发起。' : note
  const settingsLabel = missing.length ? '补充' + missing.map((i) => i.label).join('、') : [duration, '更多要求'].filter(Boolean).join(' · ')
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    if (!disabled && !running) onStart()
  }

  const tools = (
    <div className="bt-brief-tools">
      {primary && (
        <Button type="button" variant="ghost" size="xs" className="bt-settings" aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}>
          <UiIcon icon={SemIcons.sliders} size="xs" />
          <span>{expanded ? '收起要求' : settingsLabel}</span>
        </Button>
      )}
      <Button type="button" variant="ghost" size="xs" className="bt-engine" onClick={onEngine} aria-label="更改引擎、模型或输出方式">
        <BrandMark harness={engine.harness} />
        <span>
          {engine.modelInvalid
            ? `${engine.modelLabel}（需重选）`
            : [engine.modelLabel || engine.harness?.short, engine.effortLabel].filter(Boolean).join(' · ') || '选择引擎'}
        </span>
        <UiIcon icon={SemIcons.chevronDown} size="xs" />
      </Button>
    </div>
  )

  return (
    <div className="bt-brief">
      {!delegated && intro && <p className="bt-invite">{intro}</p>}
      {recent}
      {offer && (!delegated || draft.assigning) && (script || !draft.values[offer.field] || offer.choices.includes(draft.values[offer.field])) && (
        <div className="bt-choices" role="group" aria-label={offer.question}>
          {offer.choices.map((choice, index) => {
            const active = script ? draft.intent === direction[choice] : draft.values[offer.field] === choice
            const icon = [SemIcons.fileText, SemIcons.creations, SemIcons.edit][index]
            return (
              <Button type="button" key={choice} variant="ghost" className="bt-option" aria-pressed={active}
                      disabled={running} onClick={() => choose(offer.field, choice)}>
                {(active || script) && <UiIcon icon={active ? SemIcons.check : icon} size="sm" />}
                {offer.field === 'maxChars' && '每行 '}{choice}{offer.field === 'maxChars' && ' 字'}
              </Button>
            )
          })}
        </div>
      )}
      {source && !compactSource && !delegated && (
        <div className="bt-quote" data-included={included || undefined}>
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
        <div className="bt-duration">
          <span>片长</span>
          <div>
            {[15, 30, 60].map((seconds) => (
              <Button type="button" key={seconds} variant="outline" size="sm" disabled={running}
                      onClick={() => change('duration', seconds + ' 秒')}>{seconds} 秒</Button>
            ))}
            <Button type="button" variant="ghost" size="sm" onClick={() => setExpanded(true)}>自定时长</Button>
          </div>
        </div>
      )}
      <div ref={confirmation} className="bt-composer-zone">
        {notice}
        {bot.outputMode === 'draft' && !draft.assigning && <p className="bt-composer-hint" data-tone="warn">这个 Bot 会直接改项目的工作稿</p>}
        <Assignment bot={bot} project={project} draft={draft} disabled={disabled} running={running} onConfirm={onStart}
                    onDraft={onDraft} tools={tools} block={block} source={sourceLabel}>
          <Textarea ref={editor} className="bt-main-input" id={idPrefix + 'main'} rows={2} value={value} disabled={running}
                    aria-label={primary?.label || '消息'} required={primary?.required}
                    placeholder={script ? optimizing ? '粘贴想优化的原稿…' : '说说你想拍的故事…' : primary?.placeholder || (primary ? '输入' + primary.label + '…' : '说说你的想法…')}
                    onChange={(e) => setValue(e.target.value)} onKeyDown={onKey} />
          {primary && expanded && (
            <div className="bt-fields" data-script={script || undefined} id={idPrefix + 'details'}>
              {script && !optimizing && !value && <Button type="button" className="bt-import" size="xs" variant="ghost" disabled={running}
                onClick={() => { setValue(project.name); editor.current?.focus() }}>用项目名作为主题</Button>}
              {(draft.source || (source && (compactSource || delegated))) && sources.length > 0 && sourceMenu(primary.key)}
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
        </Assignment>
        {draft.assigning && block && <p className="bt-composer-hint" role="status">{block}</p>}
        {manualNote && <p className="bt-note">{manualNote}</p>}
      </div>
    </div>
  )
}
