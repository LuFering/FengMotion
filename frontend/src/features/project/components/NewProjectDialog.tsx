import { useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'

export interface NewProjectState {
  name: string
  projectId: string | null
  requestKey: string | null
  busy: boolean
  error: string
}

/** 输入只保存在弹窗内。项目落库后锁定名称，重试只补建首条对话。 */
export function NewProjectDialog({ state, onConfirm, onClose }: {
  state: NewProjectState
  onConfirm: (name: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState(state.name)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const { busy, projectId } = state
  const trimmed = name.trim()
  // 默认工作区用名称生成目录，至少需要一个可保留的字符。
  const valid = /[\p{L}\p{N}_]/u.test(trimmed)
  const error = !trimmed ? '请输入项目名称。'
    : !valid ? '名称中请至少包含一个汉字、字母、数字或下划线。'
    : trimmed === state.name ? state.error : ''

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogContent
        className="sm:max-w-[420px]"
        showCloseButton={!busy}
        onOpenAutoFocus={event => {
          event.preventDefault()
          trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          input.current?.focus()
          input.current?.select()
        }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          if (!busy && trigger.current?.isConnected) trigger.current.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>新建项目</DialogTitle>
          <DialogDescription>
            {projectId ? '项目已保存在「我的创作」，重试不会重复创建。' : '给作品起个名字，创建后直接进入工作台。'}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" aria-busy={busy} onSubmit={event => {
          event.preventDefault()
          if (!busy && valid) onConfirm(trimmed)
        }}>
          <div className="grid gap-2">
            <label htmlFor="new-project-name" className="font-medium">项目名称</label>
            <Input
              ref={input}
              id="new-project-name"
              value={projectId ? state.name : name}
              readOnly={busy || Boolean(projectId)}
              maxLength={200}
              autoComplete="off"
              aria-invalid={!valid}
              aria-describedby={error ? 'new-project-error' : undefined}
              onChange={event => setName(event.target.value)}
            />
            {error && <p id="new-project-error" role="alert" className="text-destructive break-words">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {projectId ? '稍后打开' : '取消'}
            </Button>
            <Button type="submit" disabled={busy || !valid}>
              {busy ? (projectId ? '正在打开工作台…' : '正在创建…') : (projectId ? '重试进入' : '创建并进入')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
