import type { HarnessAvailability } from '@/features/harness/hooks/useHarnesses'

/**
 * 首页「开始」按引擎探测结果分三态（纯函数）：
 * send = 已接入，直接发；queue = 还在探测，先记下这次发送，探测结束再定；
 * blocked = 探测已有结论且不可用（未接入 / 配置有误 / 状态未知），不发。
 *
 * 探测中不能当成「未接入」：首屏探测约 1~3 秒，这段时间点「开始」被拒是误报。
 */
export type HomeSendGate = 'send' | 'queue' | 'blocked'

export function homeSendGate(state: HarnessAvailability): HomeSendGate {
  if (state === 'available') return 'send'
  if (state === 'checking') return 'queue'
  return 'blocked'
}

/** 排队中的发送在探测状态变化后怎么走：继续等 / 接着发 / 取消并说明原因。 */
export function queuedSendOutcome(state: HarnessAvailability):
  | { kind: 'wait' }
  | { kind: 'send' }
  | { kind: 'cancel'; reason: string } {
  const gate = homeSendGate(state)
  if (gate === 'queue') return { kind: 'wait' }
  if (gate === 'send') return { kind: 'send' }
  return {
    kind: 'cancel',
    reason: state === 'misconfigured' ? '配置有误' : state === 'unknown' ? '接入状态未知' : '未接入',
  }
}
