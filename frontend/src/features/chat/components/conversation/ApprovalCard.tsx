import { useRef, useState, type ReactNode } from 'react'
import { submitApproval } from '@/features/creation/services/creationClient'
import type { ApprovalDecision, ApprovalRequest } from '@/api/workflowContext'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'

const labels = { allow_once: '已允许本次', allow_session: '本轮同类已允许', deny: '已拒绝' }

type Details = { renderDetails?: (content: ReactNode) => ReactNode }

export function TurnApprovals({ pending = [], renderDetails }: { pending?: ApprovalRequest[] } & Details) {
  const [receipts, setReceipts] = useState<Record<string, string>>({})
  return <>
    {Object.entries(receipts).map(([id, text]) => <div key={id} className="approval-receipt" role="status">{text}</div>)}
    {pending.filter(item => !receipts[item.approvalId]).map(item =>
      <ApprovalCard key={item.approvalId} renderDetails={renderDetails} item={item} onDecision={decision =>
        setReceipts(prev => ({ ...prev, [item.approvalId]: item.title + ' · ' + labels[decision] }))} />)}
  </>
}

export function ApprovalCard({ item, onDecision, renderDetails }: { item: ApprovalRequest; onDecision: (decision: ApprovalDecision) => void } & Details) {
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState<ApprovalDecision>()
  const [error, setError] = useState('')
  const locked = useRef(false)
  const vote = async (decision: ApprovalDecision) => {
    if (locked.current) return
    locked.current = true
    setSaving(decision)
    setError('')
    try {
      await submitApproval(item, decision, reason)
      onDecision(decision)
      window.dispatchEvent(new Event('fm-approvals-changed'))
    } catch (failure) {
      const stale = (failure as { httpStatus?: number })?.httpStatus === 409
      setError(stale ? '审批已处理或过期，请刷新进度。' : '审批提交失败，请检查连接后重试。')
      locked.current = false
      setSaving(undefined)
    }
  }
  const detail = <pre>{[item.command, ...item.paths, item.detail].filter(Boolean).join('\n') || item.toolName}</pre>
  return <section className="approval-card" data-round-id={'approval:' + item.approvalId} tabIndex={-1}
    aria-label={'等待审批 · ' + item.title} aria-busy={!!saving}>
    <header><UiIcon icon={SemIcons.shield} size="sm" />等待审批<span>{item.title}</span></header>
    <div className="approval-summary">{item.summary}</div>
    {renderDetails ? renderDetails(detail) : <details><summary>查看详情</summary>{detail}</details>}
    <Input value={reason} disabled={!!saving} aria-label="拒绝原因（可选）" placeholder="拒绝原因（可选）"
      maxLength={500} onChange={event => setReason(event.target.value)} />
    {error && <div role="alert">{error}</div>}
    <footer>
      {(['allow_once', 'allow_session', 'deny'] as const).map(decision =>
        <Button key={decision} size="sm" type="button" variant={decision === 'allow_once' ? 'default' : decision === 'deny' ? 'ghost' : 'outline'}
          disabled={!!saving} onClick={() => void vote(decision)}>
          {saving === decision ? '提交中…' : decision === 'deny' ? '拒绝' : decision === 'allow_once' ? '允许本次' : '本轮同类允许'}
        </Button>)}
    </footer>
  </section>
}
