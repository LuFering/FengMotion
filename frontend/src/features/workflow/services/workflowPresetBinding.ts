import {
  promptFirstGraph,
  type WfGraph,
  type WorkflowPresetMeta,
} from '@/features/workflow/model/workflowTemplates'
import { canvasLayout } from '@/features/workflow/model/graphLayout'
import type { ApplyPresetResult, WorkflowPreset } from '@/api/skillPresets'

export function extractPresetMeta(preset: WorkflowPreset): WorkflowPresetMeta {
  return {
    id: preset.id,
    name: preset.name || preset.mapping.name,
    slug: preset.mapping.slug,
    commitSha: preset.commitSha,
    skillPath: preset.skillPath,
    sourceRepo: preset.sourceRepo,
    requiredInputs: preset.mapping.requiredInputs.map((r) => ({ ...r })),
    reviewChecklist: [...preset.mapping.reviewChecklist],
  }
}

/**
 * 根据后端启用的 skill 预设构建工作流初始图：
 * - prompt 节点带上 promptScaffold（只作填写提示，不写进 text）、默认时长与画幅
 * - 若有 requiredInputs 或 stepMapping 里确实有步骤归到 refs，则添加 refs 节点并带出素材提示
 * - 若 stepMapping 里有步骤归到 capability，则添加 capability 节点
 * - review 节点带上 reviewChecklist 审片检查项
 * - 每个节点都带上 stepMapping 里归到它的真实步骤文本（mappedSteps），
 *   不是为了新增节点结构（题材仍共用一套骨架），而是让同一套骨架在不同 skill 下
 *   显示出真实差异 —— 之前完全没读 stepMapping，三套导入的工作流画出来一模一样（P 轮发现）。
 */
export function buildGraphFromSkillPreset(preset: WorkflowPreset): WfGraph {
  const base = promptFirstGraph('general')
  const m = preset.mapping

  const stepsByNode = new Map<string, string[]>()
  for (const step of m.stepMapping ?? []) {
    if (!step?.node) continue
    const key = String(step.node)
    const list = stepsByNode.get(key) ?? []
    if (step.step) list.push(step.step)
    stepsByNode.set(key, list)
  }

  const promptNode = base.nodes.find((n) => n.type === 'prompt')
  if (promptNode) {
    promptNode.params = {
      ...promptNode.params,
      /* 骨架不能当成用户原文：首次运行时 text 会逐字写进 prompt.original.md，
         「品牌名：/ Logo 文件：」这类没填的模板项会变成创作依据。text 只放用户写的内容。 */
      text: '',
      promptScaffold: m.promptScaffold || '',
      duration: m.defaults?.duration ?? '',
      ratio: m.defaults?.ratio || '16:9',
      mappedSteps: stepsByNode.get('prompt') ?? [],
    }
  }

  const refsSteps = stepsByNode.get('refs') ?? []
  if (m.requiredInputs.length > 0 || refsSteps.length > 0) {
    base.nodes.push({
      id: 'n-refs',
      type: 'refs',
      position: { x: 60, y: 360 },
      params: {
        projectId: '',
        assetIds: [] as string[],
        refSegmentIds: [] as string[],
        requiredInputs: m.requiredInputs.map((r) => ({ ...r })),
        mappedSteps: refsSteps,
      },
    })
    base.edges.push({
      id: 'e3',
      source: 'n-refs',
      sourcePort: 'refs',
      target: 'n-create',
      targetPort: 'refs',
    })
  }

  /* skill 自带技法步骤（select-technique → capability）才画这个节点；
     通用预设不假设有技法，没有步骤归进来就不画，不伪造结构。 */
  const capabilitySteps = stepsByNode.get('capability') ?? []
  if (capabilitySteps.length > 0) {
    base.nodes.push({
      id: 'n-capability',
      type: 'capability',
      position: { x: 60, y: 480 },
      params: { techniqueIds: [] as string[], mappedSteps: capabilitySteps },
    })
    base.edges.push({
      id: 'e5',
      source: 'n-capability',
      sourcePort: 'caps',
      target: 'n-create',
      targetPort: 'caps',
    })
  }

  const createNode = base.nodes.find((n) => n.type === 'create')
  if (createNode) {
    createNode.params = { ...createNode.params, mappedSteps: stepsByNode.get('create') ?? [] }
  }

  const reviewNode = base.nodes.find((n) => n.type === 'review')
  if (reviewNode) {
    reviewNode.params = {
      ...reviewNode.params,
      customChecklist: [...m.reviewChecklist],
      mappedSteps: stepsByNode.get('review') ?? [],
    }
  }

  const deliveryNode = base.nodes.find((n) => n.type === 'delivery')
  if (deliveryNode) {
    deliveryNode.params = { ...deliveryNode.params, mappedSteps: stepsByNode.get('delivery') ?? [] }
  }

  /* 新增的引用/技法节点会让原先固定四列排布挤在一起，按连线重新分层排一次。 */
  const positions = canvasLayout(base.nodes, base.edges)
  for (const n of base.nodes) n.position = { x: 60 + positions[n.id].x, y: 120 + positions[n.id].y }

  return base
}

/** 将 B4 PresetApplyService.ApplyResult 整理成面向用户的简明日志。 */
export function formatApplyPresetSummary(presetName: string, result: ApplyPresetResult): string {
  const guideTxt =
    result.guide === 'written' ? '已写入 skill-guide.md'
      : result.guide === 'replaced' ? '已更新 skill-guide.md'
        : 'skill-guide.md 未变化'
  const parts: string[] = [`预设「${presetName}」已写入项目：${guideTxt}`]
  if (result.componentsCopied > 0) parts.push(`复制参考组件 ${result.componentsCopied} 个`)
  const draftSummary = (result.drafts ?? []).map((d) => {
    const label = d.name === 'lookdev-brief' ? '视觉构想' : d.name === 'film-plan' ? '导演处理' : d.name
    const act = d.action === 'written' ? '已写入' : d.action === 'replaced' ? '已替换' : d.action === 'kept' ? '保留原有内容' : '未变化'
    return `${label}${act}`
  })
  if (draftSummary.length > 0) parts.push(draftSummary.join('、'))
  if (result.warnings?.length) parts.push(`提示：${result.warnings.join('；')}`)
  return parts.join('；')
}
