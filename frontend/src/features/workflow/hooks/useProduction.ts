import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { posterUrl } from '@/api/projectClient'
import { captureWorktreeFrame } from '@/api/sourceRender'
import { projectPath } from '@/features/bots/services/projectTasks'
import type { ProjectBotTask } from '@/features/bots/model/projectTasks'
import { useProjectTasks } from '@/features/bots/components/useProjectTasks'
import { useAudioPeaks } from '@/features/workbench/hooks/useAudioPeaks'
import { quietSpans } from '@/features/workbench/model/crewReview'
import { productionProgress, taskIsCurrent, type ProductionFacts, type ReviewPin } from '../model/production'
import type { ProductionPlan, WorkflowDef } from '../model/workflowTypes'

export function useProductionFacts(projectId: string | null, revision: string) {
  const [result, setResult] = useState<ProductionFacts>()
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (!projectId) return
    const abort = new AbortController()
    let busy = false
    const read = () => {
      if (busy || document.hidden || abort.signal.aborted) return
      busy = true
      void studioHttpApi().http.get<ProductionFacts>('/projects/' + encodeURIComponent(projectId) + '/production', { signal: abort.signal })
        .then(value => {
          if (abort.signal.aborted) return
          if (value?.source?.projectId !== projectId) throw new Error()
          setResult(value); setFailure('')
        }).catch(() => { if (!abort.signal.aborted) { setFailure(projectId); setResult(undefined) } }).finally(() => { busy = false })
    }
    read()
    const timer = window.setInterval(read, 4000)
    document.addEventListener('visibilitychange', read)
    return () => { abort.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', read) }
  }, [projectId, revision])
  return { facts: result?.source.projectId === projectId ? result : undefined, failed: !!projectId && failure === projectId }
}

function useMonitor(facts: ProductionFacts | undefined, tasks: ProjectBotTask[]) {
  const source = facts?.source
  const [frame, setFrame] = useState<{ key: string; url: string }>()
  const preview = tasks.find(t => !!t.previewCount && taskIsCurrent(t, source) && ['unchanged', 'applied'].includes(t.state))
  const id = source?.projectId
  const key = [id, source?.sourceHash, source?.version, preview?.taskId].join('/')
  const canSample = !!source && source.dirty === true && !source.operationBusy && !!facts?.hasDraft
  const task = preview?.taskId
  useEffect(() => {
    if (!id || !task && !canSample) return
    const abort = new AbortController()
    const { signal } = abort
    const timer = window.setTimeout(async () => {
      try {
        const api = studioHttpApi()
        if (task) {
          const images = await api.http.get<{ jpeg: string }[]>(projectPath(id) + '/' + encodeURIComponent(task) + '/previews', { signal })
          const middle = images[Math.floor(images.length / 2)]
          if (middle?.jpeg && !signal.aborted) setFrame({ key, url: 'data:image/jpeg;base64,' + middle.jpeg })
        } else {
          const shot = await captureWorktreeFrame(api.http, id, 0, signal)
          if (!signal.aborted && shot.sourceHash === source?.sourceHash) setFrame({ key, url: shot.dataUrl })
        }
      } catch { /* 取帧不可用时仍可查看带版本的成片封面。 */ }
    }, 450)
    return () => { abort.abort(); clearTimeout(timer) }
  }, [id, key, task, canSample, source?.sourceHash])
  if (frame?.key === key) return { url: frame.url, label: task ? '试渲抽帧' : '当前工作稿' }
  return id && source?.version && source.artifactPath ? { url: posterUrl(id, source.version), label: '成片 v' + source.version } : undefined
}

export function useProduction(workflow: WorkflowDef | null, save: (plan: ProductionPlan) => void, active: boolean, initialNodeId?: string) {
  const id = workflow?.projectId ?? null
  const crew = useProjectTasks(id)
  const { facts, failed } = useProductionFacts(id, String(active) + '/' + (crew.items[0]?.updatedAt ?? ''))
  const plan = workflow?.production ?? { stations: [], members: {} }
  const progress = workflow ? productionProgress(workflow, facts, crew.items) : {}
  const monitor = useMonitor(facts, crew.items)
  const source = facts?.source
  const recent = crew.items.find(t => t.role === 'review' && (!t.selection?.workflowId || t.selection.workflowId === workflow?.id)
    && taskIsCurrent(t, source))
  const review = recent && ['unchanged', 'applied'].includes(recent.state) ? recent : undefined
  const film = id && source?.artifactPath && source.status === 'clean' && review ? studioHttpApi().artifacts.contentUrl(id, source.artifactPath) : undefined
  const audio = useAudioPeaks(film, !!film)
  const pins: ReviewPin[] = [...(review?.pins ?? []), ...quietSpans(audio).map(s => ({ time: s.time, end: s.end ?? s.time, kind: 'audio', label: s.text }))]
  const audioLabel = !film ? undefined : audio.status === 'ready' ? '已分析成片混音' : audio.status === 'silent' ? '无音轨或当前环境无法解码，音量未核对' : '正在核对成片混音'
  const [selected, select] = useState<string | undefined>(initialNodeId)
  return { workflow, plan, audioLabel, save, active, crew, facts, failed, monitor, progress, pins, review, selected, select, initialNodeId,
    beforeBlocked: plan.stations.some(s => s.side === 'before' && progress[s.id] !== 'done'),
    afterBlocked: plan.stations.some(s => s.side === 'after' && progress[s.id] !== 'done'),
  }
}
export type Production = ReturnType<typeof useProduction>
