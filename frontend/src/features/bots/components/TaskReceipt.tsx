import { receiptLabel } from '../model/scout'
import type { ProjectBotTask } from '../model/projectTasks'

export function TaskReceipt({ task }: { task: ProjectBotTask }) {
  const label = receiptLabel(task)
  const upstream = task.upstreamInput
  if (!label || !upstream) return null
  const sources = [upstream.manifestPath, upstream.syncedAt, upstream.url || upstream.liveUrl, upstream.skillId,
    upstream.track, upstream.targetFile, ...upstream.targetFiles ?? [], upstream.entry, upstream.missing, upstream.replacement,
    upstream.sourceHash].filter(Boolean)
  const steps = task.capturePlan ?? upstream.steps
  return <details className="bt-receipt">
    <summary><span>{label} · {task.authority}</span> 依据 {task.evidence?.length ?? 0} · 产物 {task.downstreamArtifacts?.length ?? 0}</summary>
    <dl>
      <dt>上游需求</dt><dd>{upstream.requirement || upstream.text || '未记录原文'}</dd>
      {upstream.text && upstream.requirement && upstream.text !== upstream.requirement && <><dt>委托原文</dt><dd>{upstream.text}</dd></>}
      <dt>来源与快照</dt><dd>{sources.join(' · ') || '未记录'}</dd>
      {!!steps?.length && <><dt>抓拍计划</dt><dd>{steps.map(s => [s.action, 'selector' in s ? s.selector : 'theme' in s ? s.theme : 'ms' in s ? s.ms + ' ms' : s.label].filter(Boolean).join(' ')).join(' → ')}</dd></>}
      <dt>核验依据</dt><dd>{task.evidence?.join('\n') || '暂无引用'}</dd>
      <dt>交付产物</dt><dd>{task.downstreamArtifacts?.join('\n') || '暂无产物'}</dd>
    </dl>
  </details>
}
