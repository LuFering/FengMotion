import { boundWorkflow } from '../../model/creatorSheet'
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
  const progressWorkflow = projectBinding.loading || projectBinding.error ? null
    : boundWorkflow(projectId, projectBinding.binding, workflowsSnapshot)
  return { progressWorkflow }
}
