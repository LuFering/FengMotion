import { newIdempotencyKey } from '@/api/config'
import { toApiError } from '@/api/errors'
import { publishSignal, type IslandSignal } from '@/shared/lib/islandSignals'

/** 与请求同寿命。关闭面板不会中止已提交的导入或析木解读。 */
export function skillSignal(id = newIdempotencyKey(), startedAt = Date.now()) {
  const send = (status: IslandSignal['status'], stage: string) => publishSignal({
    id, startedAt, source: 'skill', destination: 'methods', status, stage, executing: status === 'running',
  })
  return {
    send,
    fail: (error: unknown, stage: string) => {
      if (toApiError(error).isAborted) send('cancelled', '已取消')
      else send('failed', stage)
    },
  }
}
