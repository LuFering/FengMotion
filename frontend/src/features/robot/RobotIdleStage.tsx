import type { CSSProperties } from 'react'
import { IDLE_ACT_SPECS, type RobotIdleAct } from './robotIdle'
import type { RobotPresencePhase } from './robotPresence'

interface RobotIdleStageProps {
  act: RobotIdleAct | null
  waking: boolean
  reduced: boolean
  presence?: RobotPresencePhase
}

const WHITE_KEYS = [35.5, 42.5, 49.5, 56.5, 63.5, 70.5, 77.5] as const
const BLACK_KEYS = [40.4, 47.4, 61.4, 68.4, 75.4] as const

/** 打板的上沿围绕左侧铆钉转动。下沿与握板的小爪一起回弹。 */
function Slate() {
  return <g className="fm-rp-slate">
    <rect x="78" y="26" width="23" height="16" rx="2.2" />
    <path className="fm-rp-stripes" d="M80 30l3-4h4l-3 4zm8 0 3-4h4l-3 4zm8 0 3-4h1v4Z" />
    <path className="fm-rp-take" d="M82 34h15M82 38h7m4 0h4" />
    <g className="fm-rp-hinge">
      <rect x="78" y="21" width="23" height="5" rx="1.4" />
      <path className="fm-rp-stripes" d="M80 21h4l3 5h-4zm8 0h4l3 5h-4zm8 0h4v5h-1Z" />
    </g>
    <circle className="fm-rp-paw" cx="77" cy="34" r="3.5" />
    <path className="fm-rp-clack" d="M103 22l3-3m-1 7h5m-7 4 3 3" />
  </g>
}

function PaperPlane() {
  return <g className="fm-rp-plane">
    <path className="fm-rp-wake-lines" d="M-11-2h-4M-13 1.5h-7" />
    <path className="fm-rp-sheet" d="M9 0-7-6l3 6-3 6Z" />
    <path className="fm-rp-fold" d="M8 0-4 0-7 6Z" />
  </g>
}

function StarToss() {
  return <g className="fm-rp-catch">
    <circle className="fm-rp-paw fm-rp-mitt-l" cx="38" cy="37" r="3.6" />
    <circle className="fm-rp-paw fm-rp-mitt-r" cx="82" cy="37" r="3.6" />
    <path className="fm-rp-star" d="M0-7 2-2.7 6.8-2 3.3 1.3 4.2 6 0 3.7-4.2 6-3.3 1.3-6.8-2-2-2.7Z" />
  </g>
}

/** 相纸从机身背后推出，利用绘制顺序自然遮住未洗出的部分。 */
function InstantCamera() {
  return <g className="fm-rp-camera">
    <g className="fm-rp-print">
      <rect className="fm-rp-paw" x="80" y="11.5" width="15" height="17" rx="1.2" />
      <g className="fm-rp-landscape">
        <circle cx="91" cy="15.8" r="1.7" />
        <path d="M82 23v-1.5l4-5 3.5 4 1.6-1.8L93 21v2Z" />
      </g>
    </g>
    <rect className="fm-rp-camera-body" x="77" y="27.5" width="24" height="16.5" rx="3" />
    <rect className="fm-rp-camera-light" x="79.3" y="30" width="3.3" height="2.6" rx=".6" />
    <circle className="fm-rp-lens" cx="89.5" cy="36" r="5.1" />
    <circle className="fm-rp-camera-light" cx="91.2" cy="34.6" r="1.5" />
    <circle className="fm-rp-paw" cx="76.5" cy="37" r="3.4" />
    <circle className="fm-rp-paw fm-rp-shutter" cx="98.5" cy="26" r="3.2" />
    <path className="fm-rp-flash" d="M107 18q.6 5.4 5.5 5.5-5 1-5.5 6-.6-5-5.5-6 5-.5 5.5-5.5Z" />
  </g>
}

function FilmReel() {
  return <g className="fm-rp-film">
    <g className="fm-rp-reel">
      <circle className="fm-rp-paw" cx="91" cy="26" r="12" />
      <circle className="fm-rp-hole" cx="91" cy="26" r="1.8" />
      {[0, 72, 144, 216, 288].map(angle =>
        <circle key={angle} className="fm-rp-hole" cx="91" cy="19" r="3" transform={`rotate(${angle} 91 26)`} />
      )}
    </g>
    <g className="fm-rp-strip">
      <rect className="fm-rp-camera-body" x="55" y="34" width="36" height="11" rx="1" />
      <path className="fm-rp-perfs" d="M56 35.5h34M56 43.5h34" />
      <path className="fm-rp-frames" d="M57 39.5h32" />
    </g>
    <circle className="fm-rp-paw fm-rp-pull" cx="54" cy="40" r="3.5" />
  </g>
}

function HotDrink() {
  return <g className="fm-rp-mug">
    <path className="fm-rp-handle" d="M31 31h-4a4.5 4.5 0 0 0 0 9h6" />
    <path className="fm-rp-paw" d="M30 28h17v9a6 6 0 0 1-6 6h-5a6 6 0 0 1-6-6Z" />
    <ellipse className="fm-rp-hole" cx="38.5" cy="28.5" rx="8.5" ry="2" />
    <circle className="fm-rp-paw" cx="46" cy="37" r="3.6" />
    <g className="fm-rp-vapor">
      <path className="fm-rp-steam" d="M35 24c-4-5 4-5 0-10" />
      <path className="fm-rp-steam" d="M41 24c-4-5 4-5 0-10" />
    </g>
  </g>
}

function Popcorn() {
  return <g className="fm-rp-popcorn">
    <g className="fm-rp-bucket">
      <path className="fm-rp-kernels" d="M23 29a4 4 0 0 1 3-7 3.4 3.4 0 0 1 6-2 3.7 3.7 0 0 1 6 3 3.7 3.7 0 0 1 2 6Z" />
      <path className="fm-rp-paw" d="M21 27h21l-3 16q0 1-1 1H25q-1 0-1-1Z" />
      <path className="fm-rp-stripe" d="M24 28h3.2l1.6 15H26Zm6 0h3v15h-3Zm6 0h3l-2 15h-2.8Z" />
      <path className="fm-rp-rim" d="M21 27H42" />
      <circle className="fm-rp-paw" cx="43" cy="36" r="3.6" />
    </g>
    <path className="fm-rp-pop" d="M19 19l-3-3m1 8-5-1m14-8-1-4" />
    <circle className="fm-rp-paw fm-rp-scoop" cx="83" cy="38" r="3.6" />
    <path className="fm-rp-kernels fm-rp-kernel" d="M-4 0a3.2 3.2 0 0 1 5-3.8A3 3 0 0 1 5 0a3 3 0 0 1-4 3.5A3.1 3.1 0 0 1-4 0Z" />
  </g>
}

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
      <svg key={act} className="fm-robot-stage-svg" viewBox="0 0 120 56" fill="none"
        style={showIdleFx && act ? { '--fm-act-time': IDLE_ACT_SPECS[act].durationMs + 'ms' } as CSSProperties : undefined}>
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

            {/* 指尖抓住边缘，右手先脱落，左手最后被拉向圆心。 */}
            <g className="fm-rp-grip fm-rp-grip-left">
              <ellipse cx="39" cy="32" rx="4.4" ry="3.6" />
              <path d="M37.5 30v1.7m2.6-1.7v1.7" />
            </g>
            <g className="fm-rp-grip fm-rp-grip-right">
              <ellipse cx="81" cy="32" rx="4.4" ry="3.6" />
              <path d="M79.5 30v1.7m2.6-1.7v1.7" />
            </g>
            <g className="fm-rp-wind">
              <path d="M17 16Q25 12 40 17M91 38Q99 43 109 37" />
              <path d="M29 41Q36 44 44 40M75 15Q86 10 97 16" />
            </g>

            {/* 4 道沿切向狂吸入心的速度流线 */}
            <path className="fm-rp-mote fm-rp-mote-1" d="M42.5 21.5 Q49 21 53.5 25" />
            <path className="fm-rp-mote fm-rp-mote-2" d="M77.5 34.5 Q71 35 66.5 31" />
            <path className="fm-rp-mote fm-rp-mote-3" d="M51 11.8 Q55 17 58 22.5" />
            <path className="fm-rp-mote fm-rp-mote-4" d="M69 44.2 Q65 39 62 33.5" />

            {/* 漫画感急促慌乱颤动电波（第二幕 panic 高抖期间显现） */}
            <g className="fm-rp-shiver fm-rp-shiver-l">
              <path className="fm-rp-shiver-main" d="M32 18.8l-1.9 2.6 1.5 2.6-1.8 3.2 1.8 3.2-1.5 2.6 1.9 2.6" />
              <path className="fm-rp-shiver-sub" d="M27.8 22.2c-1.4 1.8-1.4 9.8 0 11.6" />
            </g>
            <g className="fm-rp-shiver fm-rp-shiver-r">
              <path className="fm-rp-shiver-main" d="M88 18.8l1.9 2.6-1.5 2.6 1.8 3.2-1.8 3.2 1.5 2.6-1.9 2.6" />
              <path className="fm-rp-shiver-sub" d="M92.2 22.2c1.4 1.8 1.4 9.8 0 11.6" />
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
                  idx === 1 || idx === 2 || idx === 4 || idx === 5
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
              <path className="fm-rp-headband" d="M43.5 26A16.5 14 0 0 1 76.5 26" />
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
            <path className="fm-rp-z fm-rp-z-1" d="M80 26h4.2l-4.2 4.6h4.2" />
            <path className="fm-rp-z fm-rp-z-2" d="M90 20h5.2l-5.2 5.4h5.2" />
            <path className="fm-rp-z fm-rp-z-3" d="M101 15h5.8l-5.8 6h5.8" />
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

        {presence === 'present' && act === 'slate' && <Slate />}
        {presence === 'present' && act === 'plane' && <PaperPlane />}
        {presence === 'present' && act === 'catch' && <StarToss />}
        {presence === 'present' && act === 'camera' && <InstantCamera />}
        {presence === 'present' && act === 'popcorn' && <Popcorn />}
        {presence === 'present' && act === 'film' && <FilmReel />}
        {presence === 'present' && act === 'sip' && <HotDrink />}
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
