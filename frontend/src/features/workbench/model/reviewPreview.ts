import type { ProjectBotTask } from '@/features/bots/model/projectTasks'

type Pin = NonNullable<ProjectBotTask['pins']>[number]
type Sample = NonNullable<ProjectBotTask['diff']>[number]

/** 一次预览只显示同一文件的一句。播放头在样例外时保留手选，不根据最近时间猜测。 */
export function matchingSample(pins: Pin[], samples: Sample[], track: string | undefined, time: number) {
  if (!track) return -1
  const pin = pins.find(p => p.kind === 'subtitle' && p.track === track && time >= p.time && time < p.end)
  return pin ? samples.findIndex(sample => sample.time === pin.time) : -1
}

/** 按两份回执实际换行处的并集对齐短句。正文不一致时禁止猜测对应关系。 */
export function captionParts(before: string, after: string) {
  const original = before.replaceAll('\n', '')
  if (!original || original !== after.replaceAll('\n', '')) return
  const breaks = (text: string) => {
    const result = new Set<number>()
    let offset = 0
    for (const line of text.split('\n')) {
      if (!line) return
      offset += line.length
      if (offset < original.length) result.add(offset)
    }
    return result
  }
  const left = breaks(before)
  const right = breaks(after)
  if (!left || !right) return
  const stops = [...new Set([...left, ...right, original.length])].sort((a, b) => a - b)
  return stops.map((stop, i) => ({
    text: original.slice(stops[i - 1] ?? 0, stop),
    before: left.has(stop), after: right.has(stop),
  }))
}

/** 仅从同一项目的可见任务解析位置，不在历史版本上投影新稿的任务。 */
export function previewTarget(task: ProjectBotTask | undefined, sourceHash?: string, version?: number) {
  if (!task || !sourceHash || version == null || task.baseVersion != null && task.baseVersion !== version) return
  const hash = task.afterHash ?? task.sourceHash
  if (hash && hash !== sourceHash) return
  if (task.selection?.reviewTaskId && task.selection.pinIndex != null) {
    return { report: task.selection.reviewTaskId, index: task.selection.pinIndex }
  }
  if (task.pins?.length) return { report: task.taskId, index: 0 }
  if (task.trackId) return { trackId: task.trackId }
}
