import type { SVGProps } from 'react'

export interface StudioGlyphProps extends SVGProps<SVGSVGElement> {
  size?: number
  strokeWidth?: number | string
  color?: string
}

export type StudioGlyph = (props: StudioGlyphProps) => React.JSX.Element

function baseSvgProps({
  size = 16,
  strokeWidth = 1.75,
  color = 'currentColor',
  ...rest
}: StudioGlyphProps) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    focusable: 'false' as const,
    ...rest,
  }
}

/**
 * 1. 我的创作 — 影棚场记板圆角几何（取代不合语义的聊天气泡）
 * 静止为纯净线框，激活态内部通过 .ico-tint 泛起 14% 柔和主题微光。
 */
export const FmCreationsIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path
      className="ico-tint"
      d="M4 10h16v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-7Z"
      fill="currentColor"
      stroke="none"
    />
    <path d="M3.8 9.8 4.6 5.6a1.8 1.8 0 0 1 2-1.45l13.2 1.65a1.5 1.5 0 0 1 1.3 1.72L20.6 10" />
    <path d="M8.1 4.6 9.6 9.8M13.2 5.2 14.7 9.8" />
    <path d="M3.8 10h16.4v7.2a2.8 2.8 0 0 1-2.8 2.8H6.6a2.8 2.8 0 0 1-2.8-2.8V10Z" />
  </svg>
)

/**
 * 2. 参考片库 — 胶片接触印相画框（带齿孔节奏与分镜隔线）
 */
export const FmReferenceIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <rect
      className="ico-tint"
      x="7"
      y="4.5"
      width="10"
      height="15"
      rx="1.5"
      fill="currentColor"
      stroke="none"
    />
    <rect x="3.5" y="4" width="17" height="16" rx="3" />
    <path d="M7.5 4v16M16.5 4v16" />
    <path d="M7.5 12h9" />
    <path d="M3.5 8h4M3.5 16h4M16.5 8h4M16.5 16h4" />
  </svg>
)

/**
 * 3. 特效库 — 电影光学三棱镜折射（取代玩具感魔棒）
 */
export const FmFxIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path
      className="ico-tint"
      d="M11.6 5.2a1 1 0 0 1 1.72 0l6 10.6a1 1 0 0 1-.86 1.5H6.46a1 1 0 0 1-.86-1.5l6-10.6Z"
      fill="currentColor"
      stroke="none"
    />
    <path d="M11.15 4.85a1.1 1.1 0 0 1 1.9 0l5.75 10.55a1.2 1.2 0 0 1-1.05 1.78H6.45a1.2 1.2 0 0 1-1.05-1.78l5.75-10.55Z" />
    <path d="M2.2 12.6h4.9" />
    <path d="M15.4 11.4 21.2 8.8M16.2 13.2 21.6 13.2M15.3 15 20.6 18.2" />
  </svg>
)

/**
 * 4. 工作流 — 汇流节点图（清晰表达多步编排与成片汇合）
 */
export const FmWorkflowIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <rect
      className="ico-tint"
      x="9"
      y="14.75"
      width="6"
      height="5.5"
      rx="1.8"
      fill="currentColor"
      stroke="none"
    />
    <rect x="3.5" y="3.75" width="5.5" height="5.5" rx="1.8" />
    <rect x="15" y="3.75" width="5.5" height="5.5" rx="1.8" />
    <rect x="9.25" y="14.75" width="5.5" height="5.5" rx="1.8" />
    <path d="M6.25 9.25v1.3a2 2 0 0 0 2 2h7.5a2 2 0 0 0 2-2v-1.3" />
    <path d="M12 12.55v2.2" />
  </svg>
)

/**
 * 5. 资源库 — 叠层影棚素材架
 */
export const FmLibraryIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <rect
      className="ico-tint"
      x="4"
      y="4.5"
      width="16"
      height="8.5"
      rx="2.5"
      fill="currentColor"
      stroke="none"
    />
    <rect x="3.75" y="4.25" width="16.5" height="8.75" rx="2.6" />
    <path d="M6 16.5h12" />
    <path d="M8.25 19.75h7.5" />
  </svg>
)

/**
 * 6. 待发送 — 投递托盘（带向上投递箭头）
 */
export const FmPendingBoxIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path
      className="ico-tint"
      d="M4 13.5h4l1.4 2.5h5.2l1.4-2.5h4V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4.5Z"
      fill="currentColor"
      stroke="none"
    />
    <path d="M4 13.25h3.6l1.5 2.5h5.8l1.5-2.5H20" />
    <path d="M4 13.25v4.35a2.4 2.4 0 0 0 2.4 2.4h11.2a2.4 2.4 0 0 0 2.4-2.4v-4.35" />
    <path d="M12 10.75V4M8.75 7 12 3.75 15.25 7" />
  </svg>
)

/**
 * 7. 引用画面 — MotionHarness 四角光学取景框 + 中心锚点
 */
export const FmFrameRefIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <rect
      className="ico-tint"
      x="6.5"
      y="6.5"
      width="11"
      height="11"
      rx="2"
      fill="currentColor"
      stroke="none"
    />
    <path d="M4 8.5V6.2A2.2 2.2 0 0 1 6.2 4h2.3" />
    <path d="M15.5 4h2.3A2.2 2.2 0 0 1 20 6.2v2.3" />
    <path d="M20 15.5v2.3a2.2 2.2 0 0 1-2.2 2.2h-2.3" />
    <path d="M8.5 20H6.2A2.2 2.2 0 0 1 4 17.8v-2.3" />
    <circle cx="12" cy="12" r="2.35" fill="currentColor" stroke="none" />
  </svg>
)

/**
 * 8. 框选画面 — 同系四角取景框 + 虚线选区
 */
export const FmRegionPickIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <rect
      className="ico-tint"
      x="7.5"
      y="7.5"
      width="9"
      height="9"
      rx="1.5"
      fill="currentColor"
      stroke="none"
    />
    <path d="M4 8.5V6.2A2.2 2.2 0 0 1 6.2 4h2.3" />
    <path d="M15.5 4h2.3A2.2 2.2 0 0 1 20 6.2v2.3" />
    <path d="M20 15.5v2.3a2.2 2.2 0 0 1-2.2 2.2h-2.3" />
    <path d="M8.5 20H6.2A2.2 2.2 0 0 1 4 17.8v-2.3" />
    <rect x="7.5" y="7.5" width="9" height="9" rx="1.5" strokeDasharray="2.2 2.2" />
  </svg>
)

/**
 * 9. 辅助线 — 电影 16:10 构图框 + 三分法细线
 */
export const FmThirdsGuidesIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <rect x="3.25" y="4.5" width="17.5" height="15" rx="2.5" />
    <path d="M9.1 4.8v14.4M14.9 4.8v14.4" strokeOpacity="0.6" strokeWidth="1.25" />
    <path d="M3.6 9.5h16.8M3.6 14.5h16.8" strokeOpacity="0.6" strokeWidth="1.25" />
  </svg>
)

/**
 * 10. 版本对比 — 分屏刮擦线 + A/B 对向箭头
 */
export const FmCompareSplitIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path
      className="ico-tint"
      d="M6.2 4.75H12v14.5H6.2a2.45 2.45 0 0 1-2.45-2.45V7.2a2.45 2.45 0 0 1 2.45-2.45Z"
      fill="currentColor"
      stroke="none"
    />
    <path d="M9.5 4.75H6.25A2.5 2.5 0 0 0 3.75 7.25v9.5a2.5 2.5 0 0 0 2.5 2.5H9.5" />
    <path d="M14.5 4.75h3.25a2.5 2.5 0 0 1 2.5 2.5v9.5a2.5 2.5 0 0 1-2.5 2.5H14.5" />
    <path d="M12 3.25v17.5" />
    <path d="M8.4 10.2 6.8 12l1.6 1.8M15.6 10.2 17.2 12l-1.6 1.8" />
  </svg>
)

/**
 * 11. AI 导演星标 — 锐利影棚四芒星（激活态仅星体内部泛微光，无多余外框）
 */
export const FmAiSparkIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path
      className="ico-tint"
      d="M12 3.6c.45 4.25 1.15 5.95 4.65 7.25 1.1.4 2.25.65 3.75.85-3.85.5-5.65 1.25-6.95 4.65-.4 1.05-.65 2.15-.85 3.65-.45-4.2-1.15-5.95-4.65-7.25-1.1-.4-2.25-.65-3.75-.85 3.85-.5 5.65-1.25 6.95-4.65.4-1.05.65-2.15.85-3.65Z"
      fill="currentColor"
      stroke="none"
    />
    <path d="M12 3.6c.45 4.25 1.15 5.95 4.65 7.25 1.1.4 2.25.65 3.75.85-3.85.5-5.65 1.25-6.95 4.65-.4 1.05-.65 2.15-.85 3.65-.45-4.2-1.15-5.95-4.65-7.25-1.1-.4-2.25-.65-3.75-.85 3.85-.5 5.65-1.25 6.95-4.65.4-1.05.65-2.15.85-3.65Z" />
  </svg>
)

/**
 * 12. 播放（实心光学居中三角形，专为播控条与舞台校准）
 */
export const FmPlaySolidIcon: StudioGlyph = ({ size = 16, color = 'currentColor', ...rest }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={color}
    aria-hidden="true"
    focusable="false"
    {...rest}
  >
    <path d="M7.6 5.45c0-1.12 1.2-1.82 2.18-1.27l10.2 5.75c.99.56.99 1.98 0 2.54l-10.2 5.75c-.98.55-2.18-.15-2.18-1.27V5.45Z" />
  </svg>
)

/**
 * 13. 暂停（实心双圆角柱，与 FmPlaySolidIcon 等光学面积）
 */
export const FmPauseSolidIcon: StudioGlyph = ({ size = 16, color = 'currentColor', ...rest }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={color}
    aria-hidden="true"
    focusable="false"
    {...rest}
  >
    <rect x="6.25" y="4.5" width="4.25" height="15" rx="1.6" />
    <rect x="13.5" y="4.5" width="4.25" height="15" rx="1.6" />
  </svg>
)

/**
 * 14. 停止（实心圆角方块）
 */
export const FmStopSolidIcon: StudioGlyph = ({ size = 16, color = 'currentColor', ...rest }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={color}
    aria-hidden="true"
    focusable="false"
    {...rest}
  >
    <rect x="5.5" y="5.5" width="13" height="13" rx="3" />
  </svg>
)

/**
 * 15–19. T3 Code 风格精密状态微标（配合 status.ts 文字使用，非单色圆点）
 * 采用实心语义底 + var(--surf) 镂空图形；idle 刻意保持虚线空心表示静默态。
 */
export const FmStatusDoneIcon: StudioGlyph = ({ size = 14, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" {...rest}>
    <circle cx="12" cy="12" r="9.5" fill="var(--ok)" />
    <path d="M7.8 12.4 10.6 15.2 16.4 9.2" stroke="var(--surf)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const FmStatusRunningIcon: StudioGlyph = ({ size = 14, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" {...rest}>
    <circle cx="12" cy="12" r="9.5" fill="var(--acc-fg, var(--acc))" />
    <circle
      cx="12"
      cy="12"
      r="5.6"
      stroke="var(--surf)"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeDasharray="16 19"
      className="ico-spin"
      style={{ transformOrigin: '12px 12px' }}
    />
  </svg>
)

export const FmStatusWaitingIcon: StudioGlyph = ({ size = 14, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" {...rest}>
    <circle cx="12" cy="12" r="9.5" fill="var(--warn)" />
    <path d="M12 7.5v4.75l3 1.9" stroke="var(--surf)" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const FmStatusFailedIcon: StudioGlyph = ({ size = 14, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" {...rest}>
    <circle cx="12" cy="12" r="9.5" fill="var(--bad)" />
    <path d="M9 9l6 6M15 9l-6 6" stroke="var(--surf)" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
)

export const FmStatusIdleIcon: StudioGlyph = ({ size = 14, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" {...rest}>
    <circle cx="12" cy="12" r="8.5" stroke="var(--dim)" strokeWidth="1.8" strokeDasharray="2.8 2.8" />
    <circle cx="12" cy="12" r="2.2" fill="var(--dim)" />
  </svg>
)
