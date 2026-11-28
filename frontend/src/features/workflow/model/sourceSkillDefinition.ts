import type { SkillIntegration } from '@/api/skillIntegrations'
import type { WfGraph } from './workflowTemplates'

/** Saved graph is a projection of the pinned source description, never an execution prompt. */
export function buildSourceSkillDefinition(
  integration: SkillIntegration,
  positions?: Record<string, { x: number; y: number }>,
): WfGraph {
  if (integration.revision < 1 || integration.spec.purpose !== 'video') {
    throw new Error('请先保存视频技能的接入说明，再建立步骤画布。')
  }
  const ids = new Set<string>()
  const nodes = integration.spec.steps.map((step, index) => {
    if (!step.id || ids.has(step.id)) throw new Error('技能步骤标识重复或缺失，请核对接入说明。')
    ids.add(step.id)
    const saved = positions?.[step.id]
    const valid = saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)
    const row = Math.floor(index / 3)
    const column = row % 2 === 0 ? index % 3 : 2 - index % 3
    return {
      id: `skill-step:${step.id}`,
      type: 'skill-step',
      position: valid ? { ...saved } : { x: 60 + column * 296, y: 80 + row * 196 },
      params: {
        stepId: step.id, integrationRevision: integration.revision,
        title: step.title, instruction: step.instruction, sourceRef: step.sourceRef,
        checkpoint: step.checkpoint, outputs: [...step.outputs],
      },
    }
  })
  return {
    nodes,
    edges: nodes.slice(1).map((node, index) => ({
      id: `skill-order:${nodes[index].id}->${node.id}`,
      source: nodes[index].id, sourcePort: 'next', target: node.id, targetPort: 'previous',
    })),
  }
}
