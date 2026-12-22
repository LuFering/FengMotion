import type { ThemeMode } from '@/api/types/common'

/** 设置与顶栏共用同一张工作台缩略图，样片颜色独立于窗口当前主题。 */
export function ThemePreview({ theme }: { theme: ThemeMode }) {
  return (
    <svg className="fm-theme-preview" data-theme={theme} viewBox="0 0 180 100" aria-hidden="true">
      <g fill="var(--preview-accent)">
        <circle cx="7" cy="7" r="1.7" /><circle cx="13" cy="7" r="1.7" opacity=".65" /><circle cx="19" cy="7" r="1.7" opacity=".35" />
        <rect x="55" y="4" width="70" height="6" rx="3" opacity=".14" />
        <rect x="5" y="19" width="9" height="9" rx="3" />
        <path d="M6 38h7m-7 9h7m-7 9h7m-7 31h7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".45" />
      </g>
      <g fill="var(--preview-panel)" stroke="var(--preview-edge)">
        <rect x="19" y="14" width="111" height="81" rx="6" />
        <rect x="143" y="20" width="32" height="11" rx="4" />
        <rect x="135" y="76" width="40" height="19" rx="4" />
      </g>
      <rect x="25" y="20" width="99" height="44" rx="3" fill="var(--preview-soft)" />
      <path d="M42 60l23-26 14 16 11-11 17 21Z" fill="currentColor" opacity=".22" />
      <circle cx="81" cy="30" r="5" fill="var(--preview-accent)" />
      <path d="M136 39h35m-35 5h23m-23 5h29m-27 33h16" stroke="currentColor" strokeWidth="2.5" opacity=".28" strokeLinecap="round" />
      <path d="M26 73h19m3 0h44m3 0h28M26 81h40m3 0h31m3 0h20M26 89h10m3 0h48" stroke="currentColor" opacity=".28" strokeWidth="5" />
      <path d="M69 68v24" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="168" cy="88" r="3" fill="var(--preview-accent)" />
    </svg>
  )
}
