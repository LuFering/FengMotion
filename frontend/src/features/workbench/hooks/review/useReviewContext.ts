import type * as React from 'react'
import { useState, useCallback, useEffect, useRef } from 'react'
import type { AgentReference } from '@/api/studioApi'
import { workflowResourceReferences } from '@/features/workflow/services/workflowService'
import { useWorkbenchReview } from '@/features/workbench/hooks/useWorkbenchReview'
import { studioHttpApi } from '@/api'
import type { BackendCapabilityInfo } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import type { WorkflowDef } from '@/features/workflow/model/workflowTypes'
import type { WorkbenchProps } from '@/features/workbench/Workbench'

export interface UseReviewContextArgs {
  backendCapability: BackendCapabilityInfo
  capabilityProbe: number
  progressWorkflow: WorkflowDef | null
  projectId: WorkbenchProps['projectId']
  referencesEdited: React.RefObject<boolean>
  setBackendCapability: React.Dispatch<React.SetStateAction<BackendCapabilityInfo>>
  setCapabilityProbe: React.Dispatch<React.SetStateAction<number>>
}

/**
 * 工作台看片意见的上下文：维护本轮引用、意见记录与各轮摘要、当前选中的任务记录；
 * 并探测后端是否支持画面与时间段修改，连接失败时定时重探。
 */
export function useReviewContext({ backendCapability, capabilityProbe, progressWorkflow, projectId, referencesEdited, setBackendCapability, setCapabilityProbe }: UseReviewContextArgs) {
  const [references, setReferences] = useState<AgentReference[]>(() => progressWorkflow ? workflowResourceReferences(progressWorkflow) : [])
  const seededWorkflow = useRef(progressWorkflow ? `${projectId}:${progressWorkflow.id}` : null)
  useEffect(() => {
    if (!progressWorkflow) return
    const key = `${projectId}:${progressWorkflow.id}`
    if (seededWorkflow.current === key) return
    seededWorkflow.current = key
    if (referencesEdited.current) return
    const initial = workflowResourceReferences(progressWorkflow)
    setReferences(previous => previous.length ? previous : initial)
  }, [progressWorkflow, projectId, referencesEdited])
  const originalBrief = String(progressWorkflow?.nodes.find((n) => n.type === 'prompt')?.params.text ?? progressWorkflow?.description ?? '')
  const review = useWorkbenchReview(projectId, originalBrief)
  const retryBackendCapability = useCallback(() => setCapabilityProbe((n) => n + 1), [setCapabilityProbe])
  useEffect(() => {
    let active = true
    setBackendCapability({ status: 'checking' })
    void studioHttpApi().workflowContext.previewImageCapability(projectId)
      .then((capability) => {
        if (!active) return
        /* 画面与时间段需要的接口不同，分开记录，避免一项缺失把另一项也关掉。 */
        const missingForSpan: string[] = []
        if (!capability.baseVersionCheck) missingForSpan.push('版本预检校验')
        if (!capability.atomicCorrection) missingForSpan.push('原子意见保存')
        if (!capability.correctionRetryId) missingForSpan.push('重试任务标识')
        const missingForImage = capability.supported ? [...missingForSpan] : ['画面图像接收', ...missingForSpan]
        setBackendCapability({
          status: missingForSpan.length > 0 ? 'unsupported' : 'ready',
          spanSupported: missingForSpan.length === 0,
          imageSupported: missingForImage.length === 0,
          missingForSpan,
          missingForImage,
        })
      })
      .catch((err) => {
        if (!active) return
        const msg = err instanceof Error ? err.message : String(err)
        setBackendCapability({ status: 'connection_error', error: msg })
      })
    return () => { active = false }
  }, [projectId, capabilityProbe, setBackendCapability])
  /* 后端恢复后自动重探：只在「连接失败」状态下轮询，避免常态打扰服务。 */
  useEffect(() => {
    if (backendCapability.status !== 'connection_error') return
    const timer = window.setTimeout(() => setCapabilityProbe((n) => n + 1), 15000)
    return () => window.clearTimeout(timer)
  }, [backendCapability.status, capabilityProbe, setCapabilityProbe])

  return { setReferences, review, references, retryBackendCapability }
}
