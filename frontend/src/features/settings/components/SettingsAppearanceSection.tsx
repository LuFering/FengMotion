import { FONT_SCALES, THEMES } from '@/features/settings/model/settingsOptions'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Row, Seg, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { ThemePreview } from '@/shared/components/fm/ThemePreview'
import { Button } from '@/shared/ui/button'
import { handleChoiceKey } from '@/features/settings/model/choiceKey'
import {
  DEFAULT_SETTINGS,
  type FontScale,
  type Settings,
  type ThemeId,
} from '@/features/settings/model/settings-model'
import { Checkbox } from '@/shared/ui/checkbox'

export interface SettingsAppearanceSectionProps {
  onThemeChange: (theme: ThemeId) => void
  onChange: (next: Settings) => void
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void
  settings: Settings
}

/** 外观分区：主题、跟随系统明暗、界面字号与减弱动效。 */
export function SettingsAppearanceSection({ onThemeChange, onChange, set, settings }: SettingsAppearanceSectionProps) {
  const selectTheme = (theme: ThemeId) => {
    onThemeChange(theme)
  }

  const toggleFollowSystem = (checked: boolean) => {
    if (!checked) {
      set('followSystemTheme', false)
      return
    }
    const prefersDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
    const nextTheme: ThemeId = prefersDark ? 'dark' : 'light'
    document.documentElement.classList.add('theme-switching')
    onChange({ ...settings, followSystemTheme: true, theme: nextTheme })
    window.setTimeout(() => document.documentElement.classList.remove('theme-switching'), 320)
  }

  return (
    <section className="set-sec">
      <SettingsGroup title="主题">
        <div className="set-theme-grid" role="radiogroup" aria-label="主题">
          {THEMES.map((t) => (
            <Button
              variant="ghost"
              key={t.id}
              type="button"
              role="radio"
              aria-checked={settings.theme === t.id}
              tabIndex={settings.theme === t.id ? 0 : -1}
              onKeyDown={handleChoiceKey}
              className="set-rowbtn"
              data-on={settings.theme === t.id || undefined}
              onClick={() => selectTheme(t.id)}
            >
              <ThemePreview theme={t.id} />
              <span className="set-rowtxt">
                <b>{t.label}</b>
                {t.id === DEFAULT_SETTINGS.theme && <small>默认</small>}
                {settings.theme === t.id && <UiIcon icon={SemIcons.check} size="sm" className="set-ck" />}
              </span>
            </Button>
          ))}
        </div>
        <Row label="跟随系统明暗" hint="开启后自动随操作系统在深色与浅色主题之间切换">
          <Checkbox
            checked={settings.followSystemTheme}
            onCheckedChange={(v) => toggleFollowSystem(v === true)}
            aria-label="跟随系统明暗"
          />
        </Row>
      </SettingsGroup>

      <SettingsGroup title="显示与动效">
        <Row label="界面字号" hint="调整界面与对话正文的阅读尺度">
          <Seg
            ariaLabel="界面字号"
            value={settings.fontScale}
            options={FONT_SCALES}
            onChange={(v) => set('fontScale', v as FontScale)}
          />
        </Row>
        <Row label="减弱动效" hint="减少界面动画和过渡">
          <Checkbox
            checked={settings.reduceMotion}
            onCheckedChange={(v) => set('reduceMotion', v === true)}
            aria-label="减弱动效"
          />
        </Row>
      </SettingsGroup>
    </section>
  )
}
