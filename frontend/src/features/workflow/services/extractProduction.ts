import { studioHttpApi } from '@/api'
import { listSkills } from '@/api/skills'
import { getSkillIntegrationRevision } from '@/api/skillIntegrations'
import { flushLocalDocuments } from '@/shared/local-documents/localDocuments'
import type { Recipe } from '../model/production'
import type { ProductionStation, WorkflowDef } from '../model/workflowTypes'
import { uid, workflowService } from './workflow/store'

export async function extractProduction(project: string, version: number): Promise<WorkflowDef> {
  const recipe = await studioHttpApi().http.post<Recipe>('/projects/' + encodeURIComponent(project) + '/production/extract', { version })
  if (!recipe?.brief || !Array.isArray(recipe.roles) || !Array.isArray(recipe.slots)) throw new Error('未收到完整模板，请重新提炼。')
  const skill = recipe.skillId ? (await listSkills()).find(s => s.id === recipe.skillId && s.enabled) : undefined
  if (recipe.skillId && !skill) throw new Error('制作技能已停用或移除，请刷新后重试。')
  const integration = skill && recipe.integrationRevision ? await getSkillIntegrationRevision(skill.id, recipe.integrationRevision) : undefined
  if (integration && (!integration.executionReady || integration.status !== 'checked' || integration.revision !== recipe.integrationRevision)) {
    throw new Error('技能修订已变化，请重新核对。')
  }
  const stations: ProductionStation[] = recipe.roles.map(role => ({ id: uid('station'), member: { botId: role, role },
    side: role === 'script' || role === 'polish' ? 'before' : 'after' }))
  const name = '个人制片模板 · ' + (skill?.name || recipe.slots.slice(0, 2).join('与') || '自由创作')
  const production = { stations, extracted: true, slots: recipe.slots, brief: recipe.brief }
  const wf = skill ? workflowService.createFromSourceSkill(skill, name, { seedPrompt: recipe.brief, integration, production })
    : workflowService.createFromPath('prompt-first', 'general', name, { seedPrompt: recipe.brief, production })
  await flushLocalDocuments()
  return wf
}
