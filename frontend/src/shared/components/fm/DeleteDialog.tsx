import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { errorMessage } from '@/shared/lib/errorMessage'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui/dialog'

type DeleteAction = { label: string; run: () => Promise<void> }

interface DeleteDialogProps {
  title: string
  children: ReactNode
  confirm?: DeleteAction
  subset?: DeleteAction
  returnFocus: RefObject<HTMLElement | null>
  onClose: () => void
  /** 窄窗素材详情在原生 dialog 顶层，确认框必须挂在该层内。 */
  container?: HTMLElement | null
}

/** 由调用方在确认期间挂载。提交成功后关闭，失败时保留上下文和操作入口。 */
export function DeleteDialog({ title, children, confirm, subset, returnFocus, onClose, container }: DeleteDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null)
  const failure = useRef<HTMLParagraphElement>(null)
  const submitting = useRef(false)
  const [pending, setPending] = useState<'subset' | 'all' | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (error) failure.current?.focus()
  }, [error])

  const submit = async (scope: 'subset' | 'all', action: DeleteAction) => {
    if (submitting.current) return
    submitting.current = true
    setPending(scope)
    setError('')
    try {
      await action.run()
      onClose()
    } catch (cause) {
      submitting.current = false
      setError(errorMessage(cause, '删除失败，请重试。'))
      setPending(null)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !submitting.current) onClose() }}>
      <DialogContent
        className="fm-delete-dialog"
        portalContainer={container}
        showCloseButton={false}
        aria-busy={!!pending}
        onOpenAutoFocus={event => {
          event.preventDefault()
          cancel.current?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          returnFocus.current?.focus({ preventScroll: true })
        }}
        onEscapeKeyDown={event => {
          if (submitting.current || event.isComposing || event.keyCode === 229) event.preventDefault()
        }}
      >
        <DialogTitle>
          <UiIcon icon={SemIcons.trash} size="md" />
          {title}
        </DialogTitle>
        <DialogDescription asChild><div>{children}</div></DialogDescription>
        {error && <p role="alert" tabIndex={-1} ref={failure}>{error}</p>}
        <div className="fm-delete-actions">
          <Button type="button" variant="outline" ref={cancel} disabled={!!pending} onClick={onClose}>
            {confirm ? '取消' : '知道了'}
          </Button>
          {subset && (
            <Button type="button" variant="outline" disabled={!!pending} onClick={() => void submit('subset', subset)}>
              {pending === 'subset' ? '删除中…' : subset.label}
            </Button>
          )}
          {confirm && (
            <Button type="button" variant="destructive" disabled={!!pending} onClick={() => void submit('all', confirm)}>
              {pending === 'all' ? '删除中…' : confirm.label}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
