import { useEffect } from 'react'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { HOME_KEY, homeSkillChoiceKey, refreshProjectSkill, refreshSkills, setActiveHomeChoiceKey, skillPickerModel, useEnabledSkills, useProjectSkillChoice, useSkillChoice, useSkillsLoadError } from '@/features/skills/model/skillChoice'
import '@/features/skills/styles/skill-picker.css'
import { NOTICE_ICONS } from '@/shared/lib/status'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'

function SkillIssue({ label, detail, retry, disabled, compact }: {
  compact?: boolean
  label: string
  detail: string
  retry?: () => void
  disabled?: boolean
}) {
  const tone = retry ? 'error' : 'warn'
  if (compact) return (
    <HintTooltip label={retry ? label + '，点击重试' : label} meta={detail} side="top">
      <Button type="button" className="fm-skill-picker" variant="ghost" size="icon-sm"
        aria-label={retry ? label + '，重试' : label} disabled={disabled} aria-disabled={!retry} onClick={retry}>
        <UiIcon icon={SemIcons[NOTICE_ICONS[tone]]} size="sm" />
      </Button>
    </HintTooltip>
  )
  return (
    <span className="fm-hint fm-skill-error" data-tone={tone} role="status" title={detail}>
      <UiIcon icon={SemIcons[NOTICE_ICONS[tone]]} size="sm" />
      <span>{label}</span>
      {retry && <Button type="button" variant="ghost" size="xs" disabled={disabled}
        aria-label={`${label}，重试`} onClick={retry}>重试</Button>}
    </span>
  )
}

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
export function SkillPicker({ choiceKey, projectId, disabled, compact = false }: { compact?: boolean; choiceKey: string | null | undefined; projectId?: string | null; disabled?: boolean }) {
  const skills = useEnabledSkills()
  const skillsError = useSkillsLoadError()
  const effectiveChoiceKey = choiceKey === HOME_KEY ? homeSkillChoiceKey(projectId) : choiceKey
  const [choice, setChoice, choiceError] = useSkillChoice(effectiveChoiceKey)
  /* 一轮创作结束（控件重新可用）时重读：这一轮可能刚选用或换了技能。 */
  const kept = useProjectSkillChoice(projectId, disabled)
  useEffect(() => { if (choiceKey === HOME_KEY && effectiveChoiceKey) setActiveHomeChoiceKey(effectiveChoiceKey) }, [choiceKey, effectiveChoiceKey])
  if (!choiceKey) return null
  if (skillsError) return (
    <span className="fm-skill-picker-wrap">
      <SkillIssue compact={compact} label="技能未读到" detail={skillsError} disabled={disabled} retry={() => void refreshSkills()} />
    </span>
  )
  const issue = kept?.readError
    ? <SkillIssue compact={compact} label="项目技能未读到" detail={`${kept.readError} 本轮不会自动猜选。`} disabled={disabled}
        retry={() => projectId && void refreshProjectSkill(projectId)} />
    : kept?.available === false && !kept.loading
      ? <SkillIssue compact={compact} label="技能不可用" detail={kept.unavailableReason || kept.name || '请重新导入或启用'} />
      : null
  if (!skills?.length) return issue && <span className="fm-skill-picker-wrap">{issue}</span>
  const model = skillPickerModel(choice, skills, kept)
  const displayModel = choiceError
    ? { ...model, value: '__choice_read_error__', options: [{ value: '__choice_read_error__', label: '选择未恢复', disabled: true }, ...model.options] }
    : model
  const warning = kept?.readError || kept?.unavailableReason || choiceError
  const retryProject = compact && kept?.readError && projectId
  const options = retryProject
    ? [{ value: '__retry_project__', label: '重新读取项目技能' }, ...displayModel.options]
    : displayModel.options
  const neutralValue = displayModel.value === 'inherit' && kept?.skillId === 'none' ? 'inherit' : 'none'
  return (
    <span className="fm-skill-picker-wrap">
      <MenuSelect quiet label="" alwaysShowValue
                  icon={<UiIcon className="fm-skill-ic" icon={compact && warning ? SemIcons[NOTICE_ICONS.warn] : SemIcons.aiSpark} size="sm" />}
                  className="fm-skill-picker" ariaLabel="本轮技能"
                  hint={compact ? warning || '本轮技能 · ' + (options.find(o => o.value === displayModel.value)?.label || '选择技能') : choiceKey === HOME_KEY ? '选择技能' : undefined}
                  title={kept?.readError || kept?.unavailableReason || choiceError || '沿用：继续按本项目已选用的技能做；自动：按需求选择内置制作技能或导入的技能'}
                  disabled={disabled} value={displayModel.value} allValue={neutralValue}
                  options={options}
                  onChange={value => {
                    if (retryProject && value === '__retry_project__') void refreshProjectSkill(projectId)
                    else setChoice(value)
                  }} />
      {!compact && issue}
      {!compact && choiceError && <SkillIssue compact={compact} label="选择未恢复" detail={choiceError} />}
    </span>
  )
}
