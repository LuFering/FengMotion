import { useMemo } from 'react'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { WorkflowDef } from '@/features/workflow/model/workflowTypes'

export interface UseWorkflowDecisionsArgs {
  projectId: WorkbenchProps['projectId']
  workflowsSnapshot: WorkflowDef[]
}

/** 进度卡跟随的工作流：本项目最近更新的那一个（项目空间栏的待决定 / 已确认已随栏下线）。 */
export function useWorkflowDecisions({ projectId, workflowsSnapshot }: UseWorkflowDecisionsArgs) {
  /* 当前进度卡跟着「最近更新的那个工作流」走，快照刷新后卡片跟着变。 */
  const progressWorkflow = useMemo(
    () => workflowsSnapshot.find((w) => w.projectId === projectId) ?? null,
    [projectId, workflowsSnapshot],
  )
  return { progressWorkflow }
}
