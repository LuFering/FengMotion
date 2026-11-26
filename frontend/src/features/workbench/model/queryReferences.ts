import type { AgentReference } from '@/api/studioApi'

/**
 * 工作台「只提问」发送时随消息带上的引用。
 *
 * <p>规则：工作台选中的引用全部降为上下文（提问不改工程）；原本是修改动作的整片目标改成查询动作，
 * 标签随之改成中性的「整片工程」——后端并不限制这一轮改不改工程，不能写「不修改」；按 kind + 标签去重 ——
 * 此前把目标改成上下文后又额外补了一条同名的工程引用，用户气泡上方就出现「整片工程修改、整片工程修改」。
 * 只有没带任何工程引用时，才补一条整片工程上下文，让后端知道问的是哪个工程。</p>
 */
export function queryReferencesFor(references: AgentReference[], projectId: string, targetLabel?: string | null): AgentReference[] {
  const out: AgentReference[] = []
  const seen = new Set<string>()
  const push = (ref: AgentReference) => {
    const k = `${ref.kind}:${(ref.label ?? '').trim()}`
    if (seen.has(k)) return
    seen.add(k)
    out.push(ref)
  }
  for (const r of references ?? []) {
    const modifying = (r as { action?: string }).action === 'workflow_modify'
    push({
      ...r,
      role: 'context',
      ...(modifying ? { action: 'workflow_query' } : {}),
      ...(modifying && r.kind === 'project' ? { label: '整片工程' } : {}),
    } as AgentReference)
  }
  if (!out.some((r) => r.kind === 'project')) {
    push({
      id: `ref-query-${projectId}`,
      role: 'context',
      kind: 'project',
      projectId,
      label: targetLabel?.trim() || '整片工程',
      action: 'workflow_query',
    } as AgentReference)
  }
  return out
}
