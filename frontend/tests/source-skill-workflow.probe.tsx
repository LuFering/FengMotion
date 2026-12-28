/**
 * 真实 hook 的浏览器探针：把 useSourceSkillWorkflow 的返回值挂到 window.__hook，
 * 供定向测试直接调用 act / cancelRunning 并观察异步交错（不是纯函数模拟）。
 */
import { useLayoutEffect } from 'react'
import { useSourceSkillWorkflow } from '@/features/workflow/hooks/useSourceSkillWorkflow'
import type { SkillIntegrationStep } from '@/api/skillIntegrations'

export function SourceSkillHookProbe({ projectKey, workflowId, rows }: {
  projectKey: string
  workflowId: string
  rows: SkillIntegrationStep[]
}) {
  const api = useSourceSkillWorkflow({
    workflowId,
    skillId: 'skill1',
    projectId: projectKey,
    integrationRevision: 2,
    steps: rows,
    ready: true,
  })
  useLayoutEffect(() => {
    const probe = window as unknown as { __hook?: unknown }
    probe.__hook = { projectKey, workflowId, ...api }
    return () => { delete probe.__hook }
  }, [api, projectKey, workflowId])
  return null
}
