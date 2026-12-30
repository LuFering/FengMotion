import type { RobotPresencePhase } from '@/features/robot/robotPresence'

interface RobotEscapeSignProps {
  phase: RobotPresencePhase
  reduced: boolean
}

/**
 * 机器人离岗替岗图标：参考 ISO 7010 E001 消防逃生通道标识设计。
 * 居中克制在 22×22px 内，不遮挡 `.fm-island-trigger` 外圈活动环与进度环，
 * pointer-events: none 确保点击展开灵动岛等既有交互完全不受影响。
 */
export function RobotEscapeSign({ phase, reduced }: RobotEscapeSignProps) {
  if (phase !== 'escaped' && phase !== 'returning') return null

  return (
    <span
      className="fm-robot-escape-sign"
      data-phase={phase}
      data-reduced={reduced}
      aria-hidden="true"
    >
      <span className="fm-robot-escape-disc">
        <svg className="fm-robot-escape-svg" viewBox="0 0 24 24" fill="none">
          {/* 消防安全绿底指示牌 */}
          <rect className="fm-exit-plate" x="1" y="3.2" width="22" height="17.6" rx="4.2" />
          {/* 右侧逃生出口门洞 */}
          <rect className="fm-exit-door" x="14.2" y="5.6" width="6.2" height="12.8" rx="1" />
          {/* 逃生门左侧缺口让奔跑小人自然冲进门内 */}
          <path className="fm-exit-cut" d="M13.6 9.8h2.6v8.6h-2.6z" />
          {/* 经典前倾疾跑逃生小人剪影 */}
          <circle className="fm-exit-person" cx="9.8" cy="7.9" r="1.75" />
          <path
            className="fm-exit-limb"
            d="M6.4 10.6l2.8-.6 2.3 1.9 2.3-.2M9.2 10.2l-.7 3.6-2.8 1.5M8.5 13.8l3.1 1.1 1.3 3.2"
          />
          {/* 出口地板引导线 */}
          <path className="fm-exit-floor" d="M4.2 18.4h10.2" />
        </svg>
      </span>
    </span>
  )
}
