import { memo } from 'react'

/** 两束由细到宽的曝光轨迹，沿着标记的两条折带交错穿过取景框。 */
export const LightTrails = memo(function LightTrails() {
  return (
    <svg className="fm-launch-trails" viewBox="-720 -450 1440 900" preserveAspectRatio="none" fill="none">
      <defs>
        <linearGradient id="fm-stream" gradientUnits="userSpaceOnUse" x1="-720" x2="720">
          <stop stopColor="var(--brand-deep)" stopOpacity=".05" />
          <stop offset=".23" stopColor="var(--brand-sky)" />
          <stop offset=".43" stopColor="var(--brand-blue)" />
          <stop offset=".5" stopColor="var(--brand-blue)" stopOpacity="0" />
          <stop offset=".58" stopColor="var(--launch-iris)" />
          <stop offset=".82" stopColor="var(--launch-iris)" stopOpacity=".76" />
          <stop offset="1" stopColor="var(--brand-sky)" stopOpacity=".08" />
        </linearGradient>
        <path id="fm-glint" d="M-6 0 Q-.5 -.5 0 -7 Q.5 -.5 6 0 Q.5 .5 0 7 Q-.5 .5 -6 0" />
      </defs>
      {[0, 1].map(side => (
        <g key={side} transform={side ? 'rotate(180) scale(1 .76)' : undefined} stroke="url(#fm-stream)">
          {Array.from({ length: 24 }, (_, i) => {
            const t = i / 23
            const curve = `M-750 ${32 + 202 * t} C-495 ${-308 + 320 * t} -322 ${234 - 104 * t} 0 0 S510 ${-285 + 490 * t} 755 ${-44 - 238 * t}`
            return <path key={i} d={curve} strokeWidth={i === 0 ? 1.4 : .8} opacity={.7 - t * .55} />
          })}
          <path className="fm-launch-spark" pathLength="1" strokeWidth="3" strokeLinecap="round"
            d="M-750 32 C-495 -308 -322 234 0 0 S510 -285 755 -44" />
        </g>
      ))}
      {[[270,-104,1.1],[-311,58,1],[-503,-46,.58],[451,86,.74],[184,68,.55],[-174,-56,.5]].map(([x,y,s]) =>
        <use key={x} href="#fm-glint" transform={`translate(${x} ${y}) scale(${s})`} fill={x < 0 ? 'var(--brand-blue)' : 'var(--launch-iris)'} />)}
    </svg>
  )
})

/** 在 230 × 232 画板中分开底片和两片折带。定格使用未裁剪的产品 PNG。
 * 折带的四段三次曲线分别收成眼睛，三角外轮廓的六段曲线收成圆。 */
export const Mark = memo(function Mark() {
  return (
    <svg className="fm-launch-mark" viewBox="0 0 230 232" overflow="visible">
      <defs>
        <linearGradient id="fm-prism" x1=".1" y1=".1" x2=".85" y2=".64">
          <stop stopColor="var(--brand-sky)" />
          <stop offset=".54" stopColor="var(--brand-blue)" />
          <stop offset="1" stopColor="var(--launch-iris)" />
        </linearGradient>
        <linearGradient id="fm-silk" x1="1" y1="0" x2="0" y2="1">
          <stop stopColor="var(--fm-caption-ink)" />
          <stop offset="1" stopColor="var(--brand-sky)" />
        </linearGradient>
        <linearGradient id="fm-specular">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".55" stopColor="white" stopOpacity=".72" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <clipPath id="fm-triangle">
          <path className="fm-launch-outline" d="M8 48 C8 17 40 -2 67 13 C113 36 164 60 207 81 C236 96 238 132 209 149 C163 174 111 201 68 224 C40 240 8 222 8 193 C8 144 8 98 8 48 Z" />
        </clipPath>
      </defs>
      <g className="fm-launch-plate">
        <g clipPath="url(#fm-triangle)">
          <rect width="230" height="232" fill="url(#fm-prism)" />
          <rect className="fm-launch-ink" width="230" height="232" fill="var(--base)" />
        </g>
      </g>
      <g className="fm-launch-folds" fill="url(#fm-silk)">
        <path className="fm-launch-fold first" d="M38 155 C38 117 33 89 75 73 C104 62 134 55 145 48 C151 50 158 54 165 58 C157 120 67 91 38 155 Z" />
        <path className="fm-launch-fold second" d="M38 229 C38 190 35 158 75 143 C95 135 124 129 150 118 C157 183 88 158 75 207 C71 226 56 232 38 229 Z" />
      </g>
      <image className="fm-launch-original" width="237" height="237" href="./assets/brand/fengmotion-mark.png" />
      <g clipPath="url(#fm-triangle)">
        <rect className="fm-launch-shine" x="-100" y="-60" width="80" height="360" fill="url(#fm-specular)" />
      </g>
    </svg>
  )
})
