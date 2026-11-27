import React from 'react'
import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion'
import {useKitFontsReady} from '../fonts'
import {FONT_SANS} from '../theme'

const theme = {background: '#080D17', light: '#182D42', text: '#DDEAF6', accent: '#22E4FF'}
export const previewAccent = theme.accent

/** 本地矢量样品，用于演示 ProductHero 的 contain/漂浮；不是用户商品素材。 */
export const sampleProduct = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="560" viewBox="0 0 480 560">
  <defs><linearGradient id="body" x2="1" y2="1"><stop stop-color="#e5eff7"/><stop offset=".5" stop-color="#8196aa"/><stop offset="1" stop-color="#36475b"/></linearGradient></defs>
  <rect x="100" y="25" width="280" height="510" rx="65" fill="url(#body)"/>
  <rect x="117" y="44" width="246" height="472" rx="50" fill="#132335"/>
  <circle cx="240" cy="275" r="90" fill="#20394b" stroke="#22E4FF" stroke-width="6"/>
  <circle cx="240" cy="275" r="47" fill="#22E4FF"/>
  <rect x="198" y="83" width="84" height="9" rx="4" fill="#70899b"/>
  <rect x="185" y="452" width="110" height="9" rx="4" fill="#70899b"/>
</svg>`)}`

/** 预览只加中性舞台和样例标识，动画主体由原始 kit 组件执行。 */
export const PreviewStage: React.FC<{children: React.ReactNode; label: string}> = ({children, label}) => {
  const ready = useKitFontsReady()
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const lightX = 50 + Math.sin(frame / fps * 0.6) * 8
  if (!ready) return null
  return <AbsoluteFill style={{background: `radial-gradient(ellipse at ${lightX}% 40%, ${theme.light}, ${theme.background} 78%)`, fontFamily: FONT_SANS}}>
    {children}
    <div style={{position: 'absolute', left: 36, top: 28, fontSize: 20, fontWeight: 600, color: theme.text, opacity: 0.75}}>{label}</div>
    <div style={{position: 'absolute', right: 36, bottom: 24, fontSize: 16, color: theme.text, opacity: 0.65}}>KIT V2 · 参数示例</div>
  </AbsoluteFill>
}
