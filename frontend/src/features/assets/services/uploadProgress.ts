import { newIdempotencyKey } from '@/api/config'
import { publishSignal } from '@/shared/lib/islandSignals'

/** 进度用已处理的文件数，失败与取消独立计数。绝不根据时间推算字节进度。 */
export function reportUploadBatch(total: number, destination: 'assets' | 'reference', projectId?: string | null) {
  const task = { id: 'upload:' + newIdempotencyKey(), source: 'media', projectId, destination, startedAt: Date.now() } as const
  const subject = destination === 'assets' ? '素材' : '参考片'
  let finished = 0
  let failed = 0
  let cancelled = 0
  const publish = () => {
    if (finished < total) {
      publishSignal({ ...task, status: 'running', stage: `正在导入${subject} · ${finished + 1}/${total}`, progress: finished / total })
      return
    }
    const result = [`${subject}已导入 ${total - failed - cancelled}/${total}`, failed && `${failed} 个失败`, cancelled && `${cancelled} 个取消`]
    publishSignal({ ...task, status: failed ? 'failed' : cancelled ? 'cancelled' : 'done', stage: result.filter(Boolean).join(' · '), progress: 1 })
  }
  if (total > 0) publish()
  return (status: 'done' | 'failed' | 'cancelled') => {
    if (finished >= total) return
    finished++
    if (status === 'failed') failed++
    if (status === 'cancelled') cancelled++
    publish()
  }
}
