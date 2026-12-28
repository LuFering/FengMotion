import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { ProjectSceneState } from '@/api/taskClient'
import { listCreationJobs, type CreationJob } from '@/features/creation/services/creationClient'
import { extractJobEvents, type ChronicleSnapshot } from '../model/studioChronicle'
import type { ProjectSummary } from '../model/projects'

export type Snapshot = ChronicleSnapshot & {
  sceneReady?: boolean
  jobsReady?: boolean
  sceneFailed?: boolean
  jobsFailed?: boolean
}

export const isActiveJob = (job: CreationJob | null | undefined) =>
  job?.state === 'running' || job?.state === 'accepted' || job?.state === 'cancelling'

function sceneSize(scene: ProjectSceneState) {
  const film = scene.initialized ? scene.film : null
  if (!film) return undefined
  const box = 'output' in film ? film.output : film
  return box.width > 0 && box.height > 0 ? { width: box.width, height: box.height } : undefined
}

function poster(id: string, version: number | null) {
  return version ? `${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(id)}/poster?version=${version}` : undefined
}

function fromSummary(project: ProjectSummary): Snapshot | undefined {
  const version = project.workState?.latestRenderVersion
  if (version == null) return
  return { version: version || null, poster: poster(project.id, version), job: null, events: [], sceneReady: true }
}

function jobDetails(jobs: CreationJob[]): Partial<Snapshot> {
  const sorted = [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const job = sorted.find(isActiveJob) ?? sorted.find(j => j.state === 'awaiting_info') ?? sorted[0] ?? null
  return { job, events: extractJobEvents(jobs), partial: jobs.length >= 200, jobsReady: true, jobsFailed: false }
}

// 目录按搜索命中项取数。时光汇总需要完整的制作事件，不能用摘要伪造历史记录。
export function useProjectSnapshots(scope: ProjectSummary[], chronicle: boolean) {
  const [details, setDetails] = useState<Record<string, Partial<Snapshot>>>({})
  const [revision, setRevision] = useState(0)
  const retryRef = useRef<() => void>(() => {})
  const force = useRef(false)
  const readPrevious = useEffectEvent(() => details)
  const plan = JSON.stringify(scope.map(p => ({
    id: p.id, version: p.workState?.latestRenderVersion,
    active: p.workState?.state === 'creating' || p.workState?.state === 'rendering' || p.stage === 'rendering',
  })))
  useEffect(() => {
    const targets: { id: string; version?: number; active: boolean }[] = JSON.parse(plan)
    const controller = new AbortController()
    const { signal } = controller
    const running = new Set<string>()
    const failures = new Map<string, Set<'scene' | 'jobs'>>()
    // 搜索、排序或切换目录时，保留仍在范围内的活跃任务与局部重试目标。
    const previous = readPrevious()
    for (const { id } of targets) {
      const row = previous[id]
      if (isActiveJob(row?.job)) running.add(id)
      const failed = new Set<'scene' | 'jobs'>()
      if (row?.sceneFailed) failed.add('scene')
      if (row?.jobsFailed) failed.add('jobs')
      if (failed.size) failures.set(id, failed)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let busy = false
    let retryQueued = false
    let frame = 0
    let batch = new Map<string, Partial<Snapshot>>()
    const publish = () => {
      frame = 0
      if (signal.aborted || !batch.size) return
      const changes = batch
      batch = new Map()
      setDetails(previous => {
        const next = { ...previous }
        for (const [id, patch] of changes) {
          const row = { ...previous[id], ...patch }
          row.error = [row.sceneFailed && '版本未更新', row.jobsFailed && '制作记录未更新'].filter(Boolean).join('、')
          next[id] = row
        }
        return next
      })
    }
    const update = (id: string, patch: Partial<Snapshot>) => {
      if (signal.aborted) return
      batch.set(id, { ...batch.get(id), ...patch })
      if (!frame) frame = requestAnimationFrame(publish)
    }
    const read = async (mode: 'initial' | 'poll' | 'refresh' | 'retry') => {
      if (signal.aborted || document.hidden) return
      if (busy) { if (mode === 'retry') retryQueued = true; return }
      busy = true
      clearTimeout(timer)
      const queue = targets.filter(t => {
        if (mode === 'poll') return running.has(t.id)
        if (mode === 'retry') return failures.has(t.id)
        return mode === 'refresh' || chronicle || t.active || running.has(t.id) || t.version == null
      })
      let cursor = 0
      const worker = async () => {
        while (!signal.aborted && cursor < queue.length) {
          const { id, active, version } = queue[cursor++]
          const failed = failures.get(id) ?? new Set<'scene' | 'jobs'>()
          const readScene = mode === 'retry' ? failed.has('scene') : mode !== 'initial' || active || running.has(id) || version == null
          const readJobs = mode !== 'retry' || failed.has('jobs')
          // 各自到达即发布，另一个来源失败时保留已有值。两者结束后再释放并发名额。
          await Promise.all([
            readScene && studioHttpApi().task.currentScene(id, signal).then(scene => {
              const value = scene.initialized ? scene.version : null
              failed.delete('scene')
              update(id, { version: value, poster: poster(id, value), size: sceneSize(scene), sceneReady: true, sceneFailed: false })
            }).catch(() => { failed.add('scene'); update(id, { sceneFailed: true }) }),
            readJobs && listCreationJobs(id, signal).then(jobs => {
              const patch = jobDetails(jobs)
              failed.delete('jobs')
              if (isActiveJob(patch.job)) running.add(id)
              else running.delete(id)
              update(id, patch)
            }).catch(() => { failed.add('jobs'); update(id, { jobsFailed: true }) }),
          ])
          if (failed.size) failures.set(id, failed)
          else failures.delete(id)
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
      if (signal.aborted) return
      busy = false
      if (frame) cancelAnimationFrame(frame)
      publish()
      if (retryQueued) { retryQueued = false; void read('retry') }
      else if (running.size && !document.hidden) timer = setTimeout(() => void read('poll'), 7000)
    }
    const onVisible = () => { if (!document.hidden) void read('initial') }
    retryRef.current = () => void read('retry')
    void read(force.current ? 'refresh' : 'initial')
    force.current = false
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      controller.abort()
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [plan, revision, chronicle])

  const states = useMemo(() => {
    const result: Record<string, Snapshot> = Object.create(null)
    for (const project of scope) {
      const summary = fromSummary(project)
      const detail = details[project.id]
      if (summary || detail) result[project.id] = { version: null, job: null, events: [], ...summary, ...detail }
    }
    return result
  }, [scope, details])

  return { states, retry: () => retryRef.current(), refresh: () => { force.current = true; setRevision(n => n + 1) } }
}
