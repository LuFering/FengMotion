import { knownProjectTask, latestTask, roleFor, type ProjectBotTask, type Roster } from './projectTasks'

export const reviewSource = (task: ProjectBotTask) => task.afterHash ?? task.candidateHash ?? task.sourceHash

/** 标记只用于找到真实字幕文件。这里不能把时间点当作局部编辑范围，也不向接口附加轨道 ID。 */
export function subtitleOrder(review: ProjectBotTask, index: number) {
  const pin = review.pins?.[index]
  const sourceHash = reviewSource(review)
  if (!knownProjectTask(review) || roleFor(review) !== 'review' || review.advisory || !sourceHash
    || !Number.isInteger(review.baseVersion) || !Number.isInteger(index) || !pin?.track?.trim() || pin.kind !== 'subtitle'
    || !Number.isFinite(pin.time) || pin.time < 0
    || !['applied', 'reviewed', 'unchanged'].includes(review.state)) return
  return { botId: 'subtitle', selection: { reviewTaskId: review.taskId, pinIndex: index, atSeconds: pin.time, sourceHash } }
}

/** 同一轮同一文件只跟一份整轨候选。续答回执可能没有 selection，须沿原会话接续。 */
export function subtitleFollowup(items: ProjectBotTask[], review: ProjectBotTask, index: number) {
  const order = subtitleOrder(review, index)
  if (!order) return
  const track = review.pins![index].track
  const first = items.find(task => {
    const selection = task.selection
    return !task.previousTaskId && knownProjectTask(task) && task.projectId === review.projectId && task.botId === order.botId
      && selection?.reviewTaskId === review.taskId && selection.pinIndex != null
      && review.pins?.[selection.pinIndex]?.kind === 'subtitle' && review.pins[selection.pinIndex].track === track
      && (selection.sourceHash == null || selection.sourceHash === order.selection.sourceHash)
      && task.sourceHash === order.selection.sourceHash
      && task.baseVersion === review.baseVersion
  })
  const task = first && latestTask(items, first.taskId)
  if (task && (!task.track || task.track === track) && task.sourceHash === first?.sourceHash && task.baseVersion === review.baseVersion) return task
}

export function subtitleBindings(roster: Roster | undefined, track: string) {
  return roster?.bindings.filter(binding => binding.track?.replace(/^public\//, '') === track.replace(/^public\//, '')) ?? []
}

export const linkedSubtitleHint = '从已连接的轨道委托，沿用字数和采用规则。'

/** 审片转交以文件为目标，不能借此绕开已指定该文件的轨道限制。 */
export function subtitleRestriction(roster: Roster | undefined, track: string, locked: (id: string) => boolean) {
  if (!roster?.members.some(m => m.botId === 'subtitle' && m.role === 'subtitle')) return '小字不在当前项目名册中'
  const bindings = subtitleBindings(roster, track)
  for (const binding of bindings) {
    if (locked(binding.trackId)) return '对应字幕轨已锁定'
    if (binding.mode === 'advisory') return '对应字幕轨仅允许建议'
    if (binding.botId !== 'subtitle') return '请从已连接的轨道委托对应搭档'
  }
  // 只有携带 trackId 的委托能在采用后让连接跟随新字幕文件，标记接口禁止同时传入 trackId。
  if (bindings.length) return linkedSubtitleHint
}


// 同一文件多个标记共用幂等键。上次已明确失败或停止时，才能开始下一次。
export function subtitleRequestKey(report: ProjectBotTask, track: string, retry?: ProjectBotTask) {
  const first = report.pins?.findIndex(pin => pin.kind === 'subtitle' && pin.track === track)
  return 'subtitle-' + (retry?.taskId ?? report.taskId) + '-' + first
}
