import { useState } from 'react'
import type { WorkflowLaunch } from '../Workflow'
import { toast } from '@/shared/lib/toast'
import { errorMessage } from '@/shared/lib/errorMessage'
import { extractProduction } from '../services/extractProduction'

export function useExtractProduction(projectId: string, onOpen: (target: WorkflowLaunch) => void) {
  const [saving, setSaving] = useState(false)
  const save = async (version: number) => {
    if (saving || !version) return
    setSaving(true)
    try {
      const template = await extractProduction(projectId, version)
      toast('已存为可复用的工作流，原项目保持不变')
      onOpen({ projectId, templateId: template.id })
    } catch (cause) { toast(errorMessage(cause, '工作流提炼失败，请重试。')) }
    finally { setSaving(false) }
  }
  return { saving, save }
}
