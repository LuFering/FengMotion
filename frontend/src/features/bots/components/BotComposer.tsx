import { useEffect, useRef, type ReactNode } from 'react'
import { useSendShortcut } from '@/features/chat/hooks/composer/useSendShortcut'
import { SemIcons, UiIcon, type IconSource } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/shared/ui/dropdown-menu'
import { identity } from '../model/team'
import { setBotDraftText } from '../model/botDrafts'
import type { Bot } from '../model/types'

// 采用工作台的输入法与发送键约定，模型选择只写入成员配置。
export function BotComposer({ bot, draftKey, text, modelPicker, running, canStop, stopping, sendDisabled, block, onSubmit, onStop, focusKey, addMenu }: {
  bot: Bot
  draftKey: string
  text: string
  modelPicker: ReactNode
  running: boolean
  canStop: boolean
  stopping: boolean
  sendDisabled: boolean
  block: string | null
  onSubmit: (text: string) => void
  onStop: () => void
  focusKey: number
  addMenu: { id: string; label: string; hint?: string; icon: IconSource; separatorBefore?: boolean; disabled?: boolean; onSelect: () => void }[]
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const { compositionProps, onSendKeyDown } = useSendShortcut()
  const blocked = sendDisabled || running || !text.trim()
  const send = () => { if (!blocked) onSubmit(text) }
  useEffect(() => { if (focusKey) field.current?.focus() }, [focusKey])
  return (
    <div className="bt-composer-wrap">
      <div className="bt-studio-input">
        <Textarea ref={field} rows={2} aria-label="直接对话" value={text}
          placeholder={'和' + identity(bot).name + '聊聊创作想法…'}
          {...compositionProps}
          onChange={event => setBotDraftText(draftKey, event.currentTarget.value, text)}
          onKeyDown={event => onSendKeyDown(event, send)} />
        <div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Bot 设置与对话操作"><UiIcon icon={SemIcons.plus} size="md" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" collisionPadding={10} className="fm-menu">
              {addMenu.map(item => <div key={item.id}>
                {item.separatorBefore && <DropdownMenuSeparator />}
                <DropdownMenuItem className="fm-menu-item" onSelect={item.onSelect} disabled={item.disabled} title={item.hint}>
                  <UiIcon icon={item.icon} size="sm" />{item.label}
                </DropdownMenuItem>
              </div>)}
            </DropdownMenuContent>
          </DropdownMenu>
          {modelPicker}
          <Button size="icon-sm" aria-label={canStop ? '停止生成' : '发送'} disabled={canStop ? stopping : blocked}
            onClick={canStop ? onStop : send}>
            <UiIcon icon={stopping ? SemIcons.loading : canStop ? SemIcons.stop : SemIcons.arrowUp} size="md" />
          </Button>
        </div>
      </div>
      {block && !running && <p className="bt-composer-hint" role="status">{block}</p>}
      {bot.outputMode === 'draft' && <p className="bt-composer-hint" data-tone="warn">这个 Bot 会直接改项目的工作稿</p>}
    </div>
  )
}
