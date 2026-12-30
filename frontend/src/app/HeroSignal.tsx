import type { RescuePhase } from '@/features/robot/homeRescueModel'
import './styles/hero-signal.css'

/** 闪一下披风的领口，起跳时在工位留下盾形双眼徽记，仍由原按钮响应。 */
export function HeroSignal({ phase }: { phase: RescuePhase }) {
  if (phase === 'wipe') return null
  if (phase === 'notice') return <span className="fm-hero-alert" aria-hidden="true">
    <svg viewBox="0 0 18 22" className="fm-hero-bang">
      <path d="M6 4Q6 1 9 1T12 4L10.6 13Q9 15 7.4 13Z" />
      <circle cx="9" cy="18.3" r="2.4" />
    </svg>
    <svg viewBox="0 0 30 10" className="fm-hero-scarf">
      <path d="M2 0Q15 9 28 0C25 12 7 12 2 0" />
    </svg>
  </span>
  return <svg className="fm-hero-emblem" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 1.6 21 5v5.2c0 5.1-4.7 9.6-9 12.1-4.3-2.5-9-7-9-12.1V5Z"
      stroke="var(--fm-caption-ink)" strokeWidth="1.2" fill="var(--fm-cape-red)" />
    <path d="m6 13 6 3 6-3-6 6Z" fill="var(--fm-caption-ink)" />
    <path d="M9.4 7.8v2.8m5.2-2.8v2.8" stroke="var(--fm-caption-ink)" strokeWidth="2.6" strokeLinecap="round" />
  </svg>
}
