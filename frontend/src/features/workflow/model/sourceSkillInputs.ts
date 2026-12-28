/**
 * 技能步骤的未发送输入（草稿 / 附件）作用域与本地暂存。
 *
 * 键严格包含：项目 + 工作流定义 + 来源技能 + 接入修订 + 步骤。
 * - 切换步骤、切换项目或重新应用到另一版接入说明时互不串味；
 * - 写入 sessionStorage，刷新后仍保留尚未发出的要求与附件；
 * - 这里只负责读写，不在提交失败或切换界面时清理——只有调用方确认服务已受理
 *   才按原步骤、原内容清理（见 `useSourceSkillWorkflow`）。
 */
import type { AgentReference } from '@/api/studioApi'

export interface SourceInputScope {
  projectId: string
  workflowId: string
  skillId: string
  integrationRevision: number
  stepId: string
}

const DRAFT_PREFIX = 'fengmotion:source-skill-draft:'
const REFERENCES_PREFIX = 'fengmotion:source-skill-references:'

export function sourceInputKey(scope: SourceInputScope): string {
  return [
    scope.projectId,
    scope.workflowId,
    scope.skillId,
    scope.integrationRevision,
    scope.stepId,
  ].map((part) => encodeURIComponent(String(part))).join(':')
}

export function sourceDraftStorageKey(scope: SourceInputScope): string {
  return `${DRAFT_PREFIX}${sourceInputKey(scope)}`
}

export function sourceReferencesStorageKey(scope: SourceInputScope): string {
  return `${REFERENCES_PREFIX}${sourceInputKey(scope)}`
}

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

export function readSourceDraft(key: string): string {
  if (!key) return ''
  try {
    return storage()?.getItem(key) ?? ''
  } catch {
    return ''
  }
}

export function writeSourceDraft(key: string, text: string): void {
  if (!key) return
  try {
    const s = storage()
    if (!s) return
    if (text) s.setItem(key, text)
    else s.removeItem(key)
  } catch { /* 存不下只影响刷新恢复，不阻塞本次输入 */ }
}

export function readSourceReferences(key: string): AgentReference[] {
  if (!key) return []
  try {
    const raw = storage()?.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is AgentReference =>
      !!item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string')
  } catch {
    return []
  }
}

export function writeSourceReferences(key: string, references: AgentReference[]): void {
  if (!key) return
  try {
    const s = storage()
    if (!s) return
    if (references.length === 0) s.removeItem(key)
    else s.setItem(key, JSON.stringify(references))
  } catch { /* 存不下只影响刷新恢复，不阻塞本次输入 */ }
}
