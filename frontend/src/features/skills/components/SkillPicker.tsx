import { MenuSelect } from '@/shared/components/MenuSelect'
import { skillPickerModel, useEnabledSkills, useProjectSkillChoice, useSkillChoice } from '@/features/skills/model/skillChoice'

/**
 * 输入框旁的技能选择：「沿用：xxx」（项目已选用的技能，默认）/「自动」/ 指定某个技能 / 不用技能。
 *
 * 首页、对话、工作台三处共用，样式与附件用途下拉同一套（MenuSelect quiet）。
 * 没有已启用的技能时整个控件不出现 —— 不为用不上的功能占输入区。
 * 刷新后选择回到默认「沿用」，控件按项目实际沿用的技能显示（第九轮 F1）；首页还没有项目，没有沿用，显示「自动」。
 *
 * @param choiceKey 选择记在哪：会话 id；首页传 HOME_KEY
 * @param projectId 当前项目（读它沿用的技能）；首页不传
 */
export function SkillPicker({ choiceKey, projectId, disabled }: { choiceKey: string | null | undefined; projectId?: string | null; disabled?: boolean }) {
  const skills = useEnabledSkills()
  const [choice, setChoice] = useSkillChoice(choiceKey)
  /* 一轮创作结束（控件重新可用）时重读：这一轮可能刚选用或换了技能。 */
  const kept = useProjectSkillChoice(projectId, disabled)
  if (!skills || skills.length === 0 || !choiceKey) return null
  const model = skillPickerModel(choice, skills, kept)
  return (
    <MenuSelect quiet label="技能" className="fm-skill-picker" ariaLabel="本轮技能"
                title="沿用：继续按本项目已选用的技能做；自动：按需求自动挑内置工作流或导入的技能"
                /* allValue 仍是「自动」：自动时只显示「技能」（与原样一致），沿用时显示「技能 · 沿用：xxx」。 */
                disabled={disabled} value={model.value} allValue="auto"
                options={model.options}
                onChange={setChoice} />
  )
}
