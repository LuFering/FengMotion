import { useMemo } from 'react'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { WorkflowDef } from '@/features/workflow/model/workflowTypes'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'

export interface UseWorkflowDecisionsArgs {
  projectId: WorkbenchProps['projectId']
  workflowsSnapshot: WorkflowDef[]
}

/** 已明确绑定的项目只跟随绑定工作流，保存旧定义不会改变制作依据。 */
export function useWorkflowDecisions({ projectId, workflowsSnapshot }: UseWorkflowDecisionsArgs) {
  const projectBinding = useProjectWorkflowBinding(projectId)
  const progressWorkflow = useMemo(
    () => projectBinding.loading || projectBinding.error ? null
      : workflowsSnapshot.find((w) => w.projectId === projectId && (!projectBinding.binding || w.id === projectBinding.binding.workflowId)) ?? null,
    [projectId, workflowsSnapshot, projectBinding.binding, projectBinding.loading, projectBinding.error],
  )
  return { progressWorkflow }
}
