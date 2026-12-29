import type { RobotIdleAct } from './robotIdle'
import type { RobotPresencePhase } from './robotPresence'

interface RobotIdleStageProps {
  act: RobotIdleAct | null
  waking: boolean
  reduced: boolean
  presence?: RobotPresencePhase
}

const WHITE_KEYS = [35.5, 42.5, 49.5, 56.5, 63.5, 70.5, 77.5] as const
const BLACK_KEYS = [40.4, 47.4, 61.4, 68.4, 75.4] as const

/**
 * 顶栏机器人闲时矢量微道具层。
 * 渲染在 `.fm-island` 之外、`.fm-island-anchor` 之内，绝不撑开 `.fm-island` 30×30px 布局盒，
 * 也不会被 `.fm-island-core` 的 overflow: clip 裁切。
 */
export function RobotIdleStage({ act, waking, reduced, presence = 'present' }: RobotIdleStageProps) {
  const showPresenceFx = presence === 'escaping' || presence === 'returning'
  const showIdleFx = presence === 'present' && (!!act || waking)
  if (reduced || (!showPresenceFx && !showIdleFx)) return null

  return (
    <div
      className="fm-robot-stage"
      data-act={presence === 'present' ? (act ?? undefined) : undefined}
      data-wake={presence === 'present' && waking ? true : undefined}
      data-presence={showPresenceFx ? presence : undefined}
      aria-hidden="true"
    >
      <svg className="fm-robot-stage-svg" viewBox="0 0 120 56" fill="none">
        {presence === 'escaping' && (
          <defs>
            <radialGradient id="fm-vortex-sink" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--robot-vortex-sink)" stopOpacity="0.62" />
              <stop offset="52%" stopColor="var(--robot-vortex-arm)" stopOpacity="0.24" />
              <stop offset="100%" stopColor="var(--robot-vortex-arm)" stopOpacity="0" />
            </radialGradient>
          </defs>
        )}

        {presence === 'escaping' && (
          <g className="fm-rp-escape-fx">
            {/* 空间吸洞深度光晕（位于机器人圆盘背后） */}
            <circle className="fm-rp-vortex-halo" cx="60" cy="28" r="16.5" fill="url(#fm-vortex-sink)" />

            {/* 三臂由粗渐细的对数螺旋吸入带（严格收敛在 r<=18.2 内，绝不裁切顶栏） */}
            <g className="fm-rp-vortex-group">
              <path
                className="fm-rp-spiral-arm"
                d="M78.0 28.0 C77.8 36.2 71.2 42.6 62.8 43.2 C55.6 43.8 50.8 38.6 52.8 32.0 C54.2 27.6 58.2 25.4 61.6 26.8 C58.6 27.2 56.2 29.2 55.6 32.2 C54.8 36.8 58.4 40.6 63.6 39.8 C70.4 38.8 75.4 33.8 75.4 28.0 Z"
              />
              <path
                className="fm-rp-spiral-arm"
                transform="rotate(120 60 28)"
                d="M78.0 28.0 C77.8 36.2 71.2 42.6 62.8 43.2 C55.6 43.8 50.8 38.6 52.8 32.0 C54.2 27.6 58.2 25.4 61.6 26.8 C58.6 27.2 56.2 29.2 55.6 32.2 C54.8 36.8 58.4 40.6 63.6 39.8 C70.4 38.8 75.4 33.8 75.4 28.0 Z"
              />
              <path
                className="fm-rp-spiral-arm"
                transform="rotate(240 60 28)"
                d="M78.0 28.0 C77.8 36.2 71.2 42.6 62.8 43.2 C55.6 43.8 50.8 38.6 52.8 32.0 C54.2 27.6 58.2 25.4 61.6 26.8 C58.6 27.2 56.2 29.2 55.6 32.2 C54.8 36.8 58.4 40.6 63.6 39.8 C70.4 38.8 75.4 33.8 75.4 28.0 Z"
              />
            </g>

            {/* 4 道沿切向狂吸入心的速度流线 */}
            <path className="fm-rp-mote fm-rp-mote-1" d="M42.5 21.5 Q49 21 53.5 25" />
            <path className="fm-rp-mote fm-rp-mote-2" d="M77.5 34.5 Q71 35 66.5 31" />
            <path className="fm-rp-mote fm-rp-mote-3" d="M51 11.8 Q55 17 58 22.5" />
            <path className="fm-rp-mote fm-rp-mote-4" d="M69 44.2 Q65 39 62 33.5" />

            {/* 漫画感急促慌乱颤动电波（第二幕 panic 高抖期间显现） */}
            <g className="fm-rp-shiver fm-rp-shiver-l">
              <path className="fm-rp-shiver-main" d="M40.8 18.8l-1.9 2.6 1.5 2.6-1.8 3.2 1.8 3.2-1.5 2.6 1.9 2.6" />
              <path className="fm-rp-shiver-sub" d="M36.6 22.2c-1.4 1.8-1.4 9.8 0 11.6" />
            </g>
            <g className="fm-rp-shiver fm-rp-shiver-r">
              <path className="fm-rp-shiver-main" d="M79.2 18.8l1.9 2.6-1.5 2.6 1.8 3.2-1.8 3.2 1.5 2.6-1.9 2.6" />
              <path className="fm-rp-shiver-sub" d="M83.4 22.2c1.4 1.8 1.4 9.8 0 11.6" />
            </g>

            {/* 第四幕归零瞬间：圆心利落收口闪星 + 细环 */}
            <circle className="fm-rp-vanish-ring" cx="60" cy="28" r="10.5" />
            <g transform="translate(60 28)">
              <path
                className="fm-rp-vanish-star"
                d="M0-7.5c.75 4.2 2.4 5.75 7.5 7.5-5.1 1.75-6.75 3.3-7.5 7.5-.75-4.2-2.4-5.75-7.5-7.5 5.1-1.75 6.75-3.3 7.5-7.5Z"
              />
            </g>
          </g>
        )}

        {presence === 'returning' && (
          <g className="fm-rp-return-fx">
            <circle className="fm-rp-return-ring" cx="60" cy="28" r="16" />
            <circle className="fm-rp-return-ring fm-rp-return-ring-b" cx="60" cy="28" r="12" />
          </g>
        )}

        {presence === 'present' && act === 'piano' && (
          <g className="fm-rp-piano">
            {/* 迷你弧角琴身底座：贴球体下沿但不遮眼睛 */}
            <rect className="fm-rp-piano-body" x="34" y="37.2" width="52" height="10.4" rx="2.8" />
            {/* 7 个白键，部分带错峰高亮按压 */}
            {WHITE_KEYS.map((x, idx) => (
              <rect
                key={x}
                className={
                  idx === 1 || idx === 3 || idx === 5
                    ? `fm-rp-white-key fm-rp-key-press-${idx}`
                    : 'fm-rp-white-key'
                }
                x={x}
                y="38.4"
                width="6.1"
                height="7.9"
                rx="1.1"
              />
            ))}
            {/* 5 个黑键 */}
            {BLACK_KEYS.map((x) => (
              <rect
                key={x}
                className="fm-rp-black-key"
                x={x}
                y="38.3"
                width="3.6"
                height="4.8"
                rx="0.8"
              />
            ))}
            {/* 两只交替轻敲的小圆爪 */}
            <circle className="fm-rp-paw fm-rp-paw-left" cx="46" cy="37.4" r="2.8" />
            <circle className="fm-rp-paw fm-rp-paw-right" cx="74" cy="37.4" r="2.8" />
            {/* 外层负责静态定位，内层负责 CSS 浮升，避免 transform 覆盖 */}
            <g transform="translate(88 22)">
              <g className="fm-rp-note fm-rp-note-a">
                <path
                  className="fm-rp-note-fill"
                  d="M4.2 8.2a2.2 1.6-18 1 1-1-1.3v-5.3l4.8-1.4v1.7l-3.4 1v5.3Z"
                />
              </g>
            </g>
            <g transform="translate(24 24)">
              <g className="fm-rp-note fm-rp-note-b">
                <path
                  className="fm-rp-note-fill"
                  d="M4.2 8.2a2.2 1.6-18 1 1-1-1.3v-5.3l4.8-1.4v1.7l-3.4 1v5.3Z"
                />
              </g>
            </g>
          </g>
        )}

        {presence === 'present' && act === 'hum' && (
          <g className="fm-rp-hum">
            {/* 右上连音符 ♫ */}
            <g transform="translate(84 18)">
              <g className="fm-rp-note fm-rp-hum-a">
                <path
                  className="fm-rp-note-fill"
                  d="M3.2 9.2a2 1.5-15 1 1-.9-1.2v-5.9l6.5-1.6v6.9a2 1.5-15 1 1-.9-1.2v-3.8l-4.7 1.2v5.6Z"
                />
              </g>
            </g>
            {/* 右侧单音符 ♪ */}
            <g transform="translate(97 26)">
              <g className="fm-rp-note fm-rp-hum-b">
                <path
                  className="fm-rp-note-fill"
                  d="M4.2 8.2a2.2 1.6-18 1 1-1-1.3v-5.3l4.8-1.4v1.7l-3.4 1v5.3Z"
                />
              </g>
            </g>
            {/* 左侧轻盈单音符 ♪ */}
            <g transform="translate(24 21)">
              <g className="fm-rp-note fm-rp-hum-c">
                <path
                  className="fm-rp-note-fill"
                  d="M4.2 8.2a2.2 1.6-18 1 1-1-1.3v-5.3l4.8-1.4v1.7l-3.4 1v5.3Z"
                />
              </g>
            </g>
            {/* 脸颊旁柔和旋律波纹弧 */}
            <path className="fm-rp-wave fm-rp-wave-l" d="M39.5 21a11 11 0 0 0 0 11" />
            <path className="fm-rp-wave fm-rp-wave-r" d="M80.5 21a11 11 0 0 1 0 11" />
          </g>
        )}

        {presence === 'present' && act === 'groove' && (
          <g className="fm-rp-groove">
            {/* 贴合球体的极简头戴耳机与耳罩 */}
            <g className="fm-rp-phones">
              <path className="fm-rp-headband" d="M43.5 25.5A16.5 16.5 0 0 1 76.5 25.5" />
              <rect className="fm-rp-cup" x="39.6" y="21.5" width="6.2" height="11" rx="3.1" />
              <rect className="fm-rp-cup" x="74.2" y="21.5" width="6.2" height="11" rx="3.1" />
              <rect className="fm-rp-cup-accent" x="41.9" y="24.2" width="1.6" height="5.6" rx="0.8" />
              <rect className="fm-rp-cup-accent" x="76.5" y="24.2" width="1.6" height="5.6" rx="0.8" />
            </g>
            {/* 两侧微缩立体声节拍刻度 */}
            <g className="fm-rp-eq fm-rp-eq-l">
              <rect className="fm-rp-bar fm-rp-bar-1" x="28" y="23" width="2.2" height="8" rx="1.1" />
              <rect className="fm-rp-bar fm-rp-bar-2" x="32" y="20" width="2.2" height="14" rx="1.1" />
              <rect className="fm-rp-bar fm-rp-bar-3" x="36" y="24" width="2.2" height="6" rx="1.1" />
            </g>
            <g className="fm-rp-eq fm-rp-eq-r">
              <rect className="fm-rp-bar fm-rp-bar-3" x="81.8" y="24" width="2.2" height="6" rx="1.1" />
              <rect className="fm-rp-bar fm-rp-bar-2" x="85.8" y="20" width="2.2" height="14" rx="1.1" />
              <rect className="fm-rp-bar fm-rp-bar-1" x="89.8" y="23" width="2.2" height="8" rx="1.1" />
            </g>
          </g>
        )}

        {presence === 'present' && act === 'doze' && (
          <g className="fm-rp-doze">
            <path className="fm-rp-z fm-rp-z-1" d="M83 22h4.2l-4.2 4.6h4.2" />
            <path className="fm-rp-z fm-rp-z-2" d="M89.5 16.5h5.2l-5.2 5.4h5.2" />
            <path className="fm-rp-z fm-rp-z-3" d="M97 12.2h5.8l-5.8 6h5.8" />
          </g>
        )}

        {presence === 'present' && act === 'curious' && (
          <g className="fm-rp-curious">
            <path
              className="fm-rp-spark"
              d="M84.5 9.5c.6 3.1 1.4 3.9 4.5 4.5-3.1.6-3.9 1.4-4.5 4.5-.6-3.1-1.4-3.9-4.5-4.5 3.1-.6 3.9-1.4 4.5-4.5Z"
            />
            <circle className="fm-rp-spark-dot" cx="92" cy="11" r="1.4" />
            <circle className="fm-rp-spark-dot fm-rp-spark-dot-b" cx="34" cy="17" r="1.2" />
          </g>
        )}

        {presence === 'present' && waking && (
          <g className="fm-rp-wake">
            <path className="fm-rp-wake-ray fm-rp-wake-a" d="M80 12.5 85.5 8.5" />
            <path className="fm-rp-wake-ray fm-rp-wake-b" d="M83 18.5 89.5 17" />
          </g>
        )}
      </svg>
    </div>
  )
}
