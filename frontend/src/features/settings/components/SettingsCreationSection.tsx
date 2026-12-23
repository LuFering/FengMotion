import {
  ASPECT_RATIO_OPTIONS,
  CREATION_SCENE_PRESETS,
  DURATION_OPTIONS,
  FPS_OPTIONS,
  RESOLUTION_OPTIONS,
  TIME_DISPLAY_OPTIONS,
} from '@/features/settings/model/settingsOptions'
import type {
  AspectRatio,
  Settings,
  TargetDuration,
  TimeDisplay,
  VideoFps,
  VideoResolution,
} from '@/features/settings/model/settings-model'
import { Row, Seg, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { Checkbox } from '@/shared/ui/checkbox'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'

export interface SettingsCreationSectionProps {
  settings: Settings
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void
  onChange: (next: Settings) => void
}

/** 创作预设分区：一键场景规格预设包、新建项目默认参数以及工作台监看/时间线回放偏好。 */
export function SettingsCreationSection({ settings, set, onChange }: SettingsCreationSectionProps) {
  const matchedPresetId = CREATION_SCENE_PRESETS.find((p) =>
    p.aspectRatio === settings.aspectRatio
    && p.targetDuration === settings.targetDuration
    && p.fps === settings.fps
    && p.resolution === settings.resolution,
  )?.id ?? null

  return (
    <section className="set-sec">
      <SettingsGroup title="常用创作场景预设">
        <div className="set-preset-grid" role="radiogroup" aria-label="常用创作场景预设">
          {CREATION_SCENE_PRESETS.map((preset) => {
            const active = matchedPresetId === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-on={active || undefined}
                className="set-preset-card"
                onClick={() => onChange({
                  ...settings,
                  aspectRatio: preset.aspectRatio,
                  targetDuration: preset.targetDuration,
                  fps: preset.fps,
                  resolution: preset.resolution,
                })}
              >
                <span className="set-preset-card-head">
                  <b>{preset.name}</b>
                  {active && <UiIcon icon={SemIcons.check} size="xs" className="set-preset-ck" />}
                </span>
                <small>{preset.desc}</small>
                <span className="set-preset-spec num">
                  {preset.aspectRatio} · {preset.targetDuration}s · {preset.fps}fps · {preset.resolution.toUpperCase()}
                </span>
              </button>
            )
          })}
        </div>
      </SettingsGroup>

      <SettingsGroup title="新项目默认规格">
        <Row label="默认画幅" hint="新建项目或首页发起创作时的默认画面比例">
          <Seg
            ariaLabel="默认画幅"
            value={settings.aspectRatio}
            options={ASPECT_RATIO_OPTIONS}
            onChange={(v) => set('aspectRatio', v as AspectRatio)}
          />
        </Row>
        <Row label="目标时长" hint="作为新建视频项目的建议成片时长">
          <Seg
            ariaLabel="目标时长"
            value={String(settings.targetDuration)}
            options={DURATION_OPTIONS}
            onChange={(v) => set('targetDuration', Number(v) as TargetDuration)}
          />
        </Row>
        <Row label="帧率" hint="电影感推荐 24fps，通用与动效推荐 30 / 60fps">
          <Seg
            ariaLabel="帧率"
            value={String(settings.fps)}
            options={FPS_OPTIONS}
            onChange={(v) => set('fps', Number(v) as VideoFps)}
          />
        </Row>
        <Row label="默认分辨率" hint="成片导出与渲染清晰度预设">
          <Seg
            ariaLabel="默认分辨率"
            value={settings.resolution}
            options={RESOLUTION_OPTIONS}
            onChange={(v) => set('resolution', v as VideoResolution)}
          />
        </Row>
      </SettingsGroup>

      <SettingsGroup title="工作台预览与回放">
        <Row label="成片循环播放" hint="工作台监看器播到片尾后自动重播">
          <Checkbox
            checked={settings.previewLoop}
            onCheckedChange={(v) => set('previewLoop', v === true)}
            aria-label="成片循环播放"
          />
        </Row>
        <Row label="选区默认循环" hint="进入工作台时默认开启选区循环回放开关">
          <Checkbox
            checked={settings.loopSelectionByDefault}
            onCheckedChange={(v) => set('loopSelectionByDefault', v === true)}
            aria-label="选区默认循环"
          />
        </Row>
        <Row label="静音开始预览" hint="打开视频预览时默认静音，避免突然外放打扰">
          <Checkbox
            checked={settings.previewMuted}
            onCheckedChange={(v) => set('previewMuted', v === true)}
            aria-label="静音开始预览"
          />
        </Row>
        <Row label="时间显示格式" hint="时间线与预览播放头的时间读数风格">
          <Seg
            ariaLabel="时间显示格式"
            value={settings.timeDisplay}
            options={TIME_DISPLAY_OPTIONS}
            onChange={(v) => set('timeDisplay', v as TimeDisplay)}
          />
        </Row>
      </SettingsGroup>
    </section>
  )
}
