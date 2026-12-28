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

// 激活内填与描边共用轮廓，直接渲染时默认只显示线框。
const tint = { className: 'ico-tint', fill: 'currentColor', fillOpacity: 0 } as const

/** 上下文压缩 — 两段对话向中间的摘要行收拢。 */
export const FmCompactContextIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path d="M12 2v6m-3.5-3.5L12 8l3.5-3.5" />
    <path d="M3 12h18" />
    <path d="M12 22v-6m-3.5 3.5L12 16l3.5 3.5" />
  </svg>
)

/** 首页 — 屋脊、檐角与留白门洞由一条连续轮廓勾出。 */
export const FmHomeIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path
      {...tint}
      d="M3.25 11c0-1.5.32-2.18 1.55-3.1l5-3.75c1.66-1.24 2.74-1.24 4.4 0l5 3.75c1.23.92 1.55 1.6 1.55 3.1v6.75a3 3 0 0 1-3 3h-3V16a2.75 2.75 0 0 0-5.5 0v4.75h-3a3 3 0 0 1-3-3Z"
    />
  </svg>
)

/** 我的创作 — 上沿右抬 6°，两道斜纹止于底箱的水平合缝。 */
export const FmCreationsIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path {...tint} d="M3.25 9.75h17.5V18A2.75 2.75 0 0 1 18 20.75H6A2.75 2.75 0 0 1 3.25 18Z" />
    <path d="M3.25 9.75 2.95 7q-.23-2.15 1.92-2.38L18 3.24q2.05-.22 2.26 1.83l.49 4.68" />
    <path d="M7.5 4.35 10.2 9.75M13 3.75l3 6" />
  </svg>
)

/** 参考片库 — 直接在画幅两侧开齿槽，给中央取景十字留足间距。 */
export const FmReferenceIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <rect {...tint} x="2.75" y="4.5" width="18.5" height="15" rx="2.8" />
    <path d="M2.75 8.25h2.5M2.75 15.75h2.5M21.25 8.25h-2.5M21.25 15.75h-2.5" />
    <path d="M9.5 12h5M12 9.5v5" />
  </svg>
)

/** 特效库 — 主星稍向左下偏移，为右上角的伴星留白。 */
export const FmFxIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path
      {...tint}
      d="M10.75 5.5C12 10.75 13.25 12 18.5 13.25 13.25 14.5 12 15.75 10.75 21 9.5 15.75 8.25 14.5 3 13.25 8.25 12 9.5 10.75 10.75 5.5Z"
    />
    <path d="M18.5 3v5M16 5.5h5" />
  </svg>
)

/** 工作流 — 两条 S 曲线沿中轴汇入下方产出节点。 */
export const FmWorkflowIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <circle cx="6" cy="6" r="2.9" />
    <circle cx="18" cy="6" r="2.9" />
    <path d="M6 8.9C6 13.25 12 10.5 12 15M18 8.9C18 13.25 12 10.5 12 15" />
    <rect {...tint} x="8.75" y="15" width="6.5" height="5.75" rx="1.55" />
  </svg>
)

/** 资源库 — 主画幅下方只保留两层卡片微翘的底边。 */
export const FmLibraryIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <rect {...tint} x="3.25" y="3.25" width="17.5" height="10.25" rx="2.8" />
    <path d="M5.25 16.5q.75.75 2.5.75h8.5q1.75 0 2.5-.75" />
    <path d="M7.5 20.25q.75.5 2.25.5h4.5q1.5 0 2.25-.5" />
  </svg>
)

/** 待发送 — 托盘凹槽与投递箭头沿中轴对齐。 */
export const FmPendingBoxIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path
      {...tint}
      d="M3.25 12.75H6.5C9.25 12.75 7.75 16 11 16h2c3.25 0 1.75-3.25 4.5-3.25h3.25V18A2.75 2.75 0 0 1 18 20.75H6A2.75 2.75 0 0 1 3.25 18Z"
    />
    <path d="M12 11.25v-8M8.25 7 12 3.25 15.75 7" />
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

/** AI 导演 — 四段对称曲线构成单枚星芒，小尺寸下保持中心通透。 */
export const FmAiSparkIcon: StudioGlyph = (props) => (
  <svg {...baseSvgProps(props)}>
    <path {...tint} d="M12 3C13.7 9 15 10.3 21 12 15 13.7 13.7 15 12 21 10.3 15 9 13.7 3 12 9 10.3 10.3 9 12 3Z" />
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

/** 状态微标与 status.ts 文字配对，12px 下内部笔画保持约 1.2px。 */
function statusSvgProps(props: StudioGlyphProps) {
  return baseSvgProps({ size: 14, stroke: 'none', ...props })
}

const statusMark = { stroke: 'var(--surf)', strokeWidth: 2.4 } as const

export const FmStatusDoneIcon: StudioGlyph = (props) => (
  <svg {...statusSvgProps(props)}>
    <circle cx="12" cy="12" r="9" fill="var(--ok)" />
    <path {...statusMark} d="m7.75 12 2.85 2.85 5.65-5.7" />
  </svg>
)

export const FmStatusRunningIcon: StudioGlyph = (props) => (
  <svg {...statusSvgProps(props)}>
    <circle cx="12" cy="12" r="9" fill="var(--acc-fg, var(--acc))" />
    <path {...statusMark} d="M12 7.5A4.5 4.5 0 1 1 7.5 12" className="ico-spin" />
  </svg>
)

export const FmStatusWaitingIcon: StudioGlyph = (props) => (
  <svg {...statusSvgProps(props)}>
    <circle cx="12" cy="12" r="9" fill="var(--warn)" />
    <path {...statusMark} d="M12 7.5V12l3.25 2" />
  </svg>
)

export const FmStatusFailedIcon: StudioGlyph = (props) => (
  <svg {...statusSvgProps(props)}>
    <circle cx="12" cy="12" r="9" fill="var(--bad)" />
    <path {...statusMark} d="M8.8 8.8 15.2 15.2M15.2 8.8 8.8 15.2" />
  </svg>
)

export const FmStatusIdleIcon: StudioGlyph = (props) => (
  <svg {...statusSvgProps(props)}>
    <circle
      cx="12" cy="12" r="8" stroke="var(--dim)" strokeWidth="2"
      pathLength="24" strokeDasharray="2 2" strokeDashoffset="1"
    />
    <circle cx="12" cy="12" r="2.25" fill="var(--dim)" />
  </svg>
)
