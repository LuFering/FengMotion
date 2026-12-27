import type { ReactNode } from 'react'
import { UiIcon } from '@/shared/icons/UiIcon'
import { HintTooltip } from '@/shared/ui/tooltip'
import type { StatusKey } from '@/shared/lib/status'
import type { Harness } from '@/features/harness/model/harnesses'
import { identity } from '../model/team'
import companion from './companion.webp'
import '../styles/member-face.css'
import type { Bot, BotIconKey } from '../model/types'
import { botIcon } from './botFormat'

/**
 * 圆形头像：低饱和色标底 + 职责图标（色标见 brand.css `.fm-project-tone`）。
 * badge 只用于运行中 / 失败等需要引起注意的状态，并且必须带文字提示。
 */
export function BotAvatar({ icon, tone, size = 32, badge }: {
  icon: BotIconKey
  tone: number
  size?: 24 | 28 | 32 | 40 | 48
  badge?: { s: StatusKey; label: string } | null
}) {
  const face = (
    <span className="bt-avatar fm-project-tone" data-tone={((tone % 6) + 6) % 6} data-size={size} aria-hidden={badge ? undefined : true}>
      <UiIcon icon={botIcon(icon)} size={size <= 28 ? 'xs' : size >= 48 ? 'lg' : 'sm'} />
      {badge && <i className="bt-avatar-badge fm-dot" data-s={badge.s} />}
      {badge && <span className="sr-only">{badge.label}</span>}
    </span>
  )
  if (!badge) return face
  return <HintTooltip label={badge.label} side="right">{face}</HintTooltip>
}

/** 品牌图标（CSS mask，按当前文字色上色，三主题一致）。 */
export function BrandMark({ harness }: { harness: Harness | null }) {
  if (!harness) return <span className="bt-brand" data-empty="" aria-hidden="true" />
  return (
    <span className="bt-brand" aria-hidden="true"
          style={{ maskImage: `url(${harness.icon})`, WebkitMaskImage: `url(${harness.icon})` }} />
  )
}

/** 资料卡分组：外置小标题 + 单层卡，行间发丝线。 */
export function ProfileGroup({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="bt-pg" aria-label={title}>
      <header className="bt-pg-head">
        <b>{title}</b>
        {hint && <small>{hint}</small>}
      </header>
      <div className="bt-pg-card">{children}</div>
    </section>
  )
}

/** 资料卡里的一行：上方标签（可带说明），下方控件。 */
export function ProfileField({ label, hint, htmlFor, inline, children }: {
  label: ReactNode
  hint?: ReactNode
  htmlFor?: string
  /** 标签与控件同一行（短控件） */
  inline?: boolean
  children: ReactNode
}) {
  return (
    <div className="bt-pf" data-inline={inline ? '' : undefined}>
      <div className="bt-pf-label">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {hint && <em>{hint}</em>}
      </div>
      <div className="bt-pf-control">{children}</div>
    </div>
  )
}

export function MemberFace({ bot, size }: { bot: Bot; size: 24 | 40 | 48 | 80 }) {
  return <MemberPortrait portrait={identity(bot).portrait} icon={bot.icon} tone={bot.tone} size={size} />
}

export function MemberPortrait({ portrait, icon, tone, size }: Pick<Bot, 'icon' | 'tone'> & {
  portrait: string | null; size: 24 | 40 | 48 | 80
}) {
  if (!portrait) return <BotAvatar icon={icon} tone={tone} size={size === 80 ? 48 : size} />
  return (
    <span aria-hidden="true" className="bt-member-face" data-face={portrait} data-size={size}>
      {portrait === 'script' && <img src={companion} alt="" draggable={false} />}
    </span>
  )
}
