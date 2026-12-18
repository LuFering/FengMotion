import { useEffect } from 'react'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { Button } from '@/shared/ui/button'
import { HOME_KEY, homeSkillChoiceKey, refreshProjectSkill, refreshSkills, setActiveHomeChoiceKey, skillPickerModel, useEnabledSkills, useProjectSkillChoice, useSkillChoice, useSkillsLoadError } from '@/features/skills/model/skillChoice'
import '@/features/skills/styles/skill-picker.css'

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
  const skillsError = useSkillsLoadError()
  const effectiveChoiceKey = choiceKey === HOME_KEY ? homeSkillChoiceKey(projectId) : choiceKey
  const [choice, setChoice, choiceError] = useSkillChoice(effectiveChoiceKey)
  /* 一轮创作结束（控件重新可用）时重读：这一轮可能刚选用或换了技能。 */
  const kept = useProjectSkillChoice(projectId, disabled)
  useEffect(() => { if (choiceKey === HOME_KEY && effectiveChoiceKey) setActiveHomeChoiceKey(effectiveChoiceKey) }, [choiceKey, effectiveChoiceKey])
  if (!choiceKey) return null
  if (skillsError) return <span className="fm-skill-picker-wrap"><span className="fm-skill-error" role="status">技能清单未读到<Button variant="ghost" size="xs" disabled={disabled} title={skillsError} onClick={() => void refreshSkills()}>重试</Button></span></span>
  if (!skills || skills.length === 0) {
    return kept?.readError
      ? <span className="text-xs text-destructive" role="status">项目技能状态读取失败<Button variant="ghost" size="xs" disabled={disabled} onClick={() => projectId && void refreshProjectSkill(projectId)}>重试</Button></span>
      : kept?.available === false && !kept.loading
        ? <span className="text-xs text-destructive" role="status">项目技能不可用：{kept.unavailableReason || kept.name || '请重新导入或启用'}</span>
        : null
  }
  const model = skillPickerModel(choice, skills, kept)
  const displayModel = choiceError
    ? { ...model, value: '__choice_read_error__', options: [{ value: '__choice_read_error__', label: '选择未恢复', disabled: true }, ...model.options] }
    : model
  const neutralValue = displayModel.value === 'inherit' && kept?.skillId === 'none' ? 'inherit' : 'none'
  return (
    <span className="fm-skill-picker-wrap">
      <MenuSelect quiet label="" alwaysShowValue
                  icon={<svg className="fm-skill-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" /><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" /></svg>}
                  className="fm-skill-picker" ariaLabel="本轮技能"
                  title={kept?.readError || kept?.unavailableReason || choiceError || '沿用：继续按本项目已选用的技能做；自动：按需求选择内置制作技能或导入的技能'}
                  disabled={disabled} value={displayModel.value} allValue={neutralValue}
                  options={displayModel.options}
                  onChange={setChoice} />
      {kept?.readError && <span className="text-xs text-destructive" role="status">项目技能状态读取失败，本轮不会自动猜选<Button variant="ghost" size="xs" disabled={disabled} onClick={() => projectId && void refreshProjectSkill(projectId)}>重试</Button></span>}
      {/* 不可用原因往往是一长句：控件里只留短状态，完整原因放悬停提示，不让输入区上方多出两行红字 */}
      {kept?.available === false && !kept.loading && !kept.readError && <span className="fm-skill-warn" role="status" title={kept.unavailableReason || '项目沿用技能不可用'}>技能不可用</span>}
      {choiceError && <span className="text-xs text-destructive" role="status">{choiceError}</span>}
    </span>
  )
}
