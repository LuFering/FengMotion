import { MenuSelect } from '@/shared/components/MenuSelect'
import { useEnabledSkills, useSkillChoice } from '@/features/skills/model/skillChoice'

/**
 * 输入框旁的技能选择：「自动」（默认）/ 指定某个技能 / 不用技能。
 *
 * 首页、对话、工作台三处共用，样式与附件用途下拉同一套（MenuSelect quiet）。
 * 没有已启用的技能时整个控件不出现 —— 不为用不上的功能占输入区。
 *
 * @param choiceKey 选择记在哪：会话 id；首页传 HOME_KEY
 */
export function SkillPicker({ choiceKey, disabled }: { choiceKey: string | null | undefined; disabled?: boolean }) {
  const skills = useEnabledSkills()
  const [choice, setChoice] = useSkillChoice(choiceKey)
  if (!skills || skills.length === 0 || !choiceKey) return null
  /* 指定的技能被停用 / 删除后，显示回「自动」（后端同样按自动处理）。 */
  const value = choice === 'auto' || choice === 'none' || skills.some((s) => s.id === choice) ? choice : 'auto'
  return (
    <MenuSelect quiet label="技能" className="fm-skill-picker" ariaLabel="本轮技能"
                title="自动：按需求匹配导入的技能；项目已选用的技能会沿用"
                disabled={disabled} value={value} allValue="auto"
                options={[
                  { value: 'auto', label: '自动' },
                  ...skills.map((s) => ({ value: s.id, label: s.name })),
                  { value: 'none', label: '不用技能' },
                ]}
                onChange={setChoice} />
  )
}
