import type { AgentReference } from '@/api/studioApi'

/**
 * 画面引用（选一帧 / 选时间段）写给 Agent 的白话说明。
 *
 * <p>为什么不再把引用对象原样 JSON 化：实时画面的引用 id 形如 `preview:scene:2:live:20067`，
 * 口播修改轮里 Agent 把末尾的 20067 读成「目标时长 20.067 秒」，把片子从 29.1 秒剪成了 20.067 秒（RC4）；
 * 时间段原先写「（时长 Z 秒）」，出片前需求核对又把选段长度当成片长（RC5）。
 * 所以这里只说三件事：用户指的是哪一刻 / 哪一段、在哪条画面上、这不是目标时长。</p>
 */

type PreviewRef = Extract<AgentReference, { kind: 'preview' }>

const seconds = (v: number) => `${(Math.round(v * 100) / 100).toFixed(2)} 秒`

/** 引用所在画面的名字（场景名 / 版本名），没有就不写，不拿内部 id 顶替。 */
function onWhat(ref: PreviewRef): string {
  const name = ref.label.split(' · ')[0]?.trim()
  return name ? `（画面：${name}）` : ''
}

/** 一条画面引用的白话；不是画面引用或缺时间时返回 null，调用方照原路处理。 */
export function previewReferenceSentence(ref: AgentReference): string | null {
  if (ref.kind !== 'preview') return null
  const role = ref.role === 'target' ? '' : '（仅作参考，不是要改的地方）'
  if (typeof ref.timeSeconds === 'number' && typeof ref.endTimeSeconds === 'number' && ref.endTimeSeconds > ref.timeSeconds) {
    return `改动范围：用户圈的是第 ${seconds(ref.timeSeconds)} 到第 ${seconds(ref.endTimeSeconds)} 之间的画面${onWhat(ref)}${role}。这是要改的位置，不是成片的目标时长。`
  }
  if (typeof ref.timeSeconds === 'number') {
    const area = ref.bbox ? '里框出的区域' : '这一帧'
    return `用户指着第 ${seconds(ref.timeSeconds)} ${area}${onWhat(ref)}${role}。这是被指的画面时间，不是目标时长。`
  }
  if (ref.bbox) return `用户在画面里框出了一块区域${onWhat(ref)}${role}。`
  return null
}

/**
 * 本轮所有画面引用的说明段；没有画面引用返回空串。
 *
 * <p>末尾统一补一句「片长不变」：用户没提时长时，选帧 / 选段都不该让成片变长或变短。</p>
 */
export function previewReferencesBrief(refs: AgentReference[]): string {
  const lines = refs.map(previewReferenceSentence).filter((s): s is string => Boolean(s))
  if (lines.length === 0) return ''
  return [
    ...lines,
    '用户没有明确要求改时长时，成片总时长保持不变。',
  ].join('\n')
}
