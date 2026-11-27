/**
 * kit 自带中文字体：Noto Sans SC（思源黑体同源）子集，SIL Open Font License 1.1，许可原文见 fonts/OFL.txt。
 *
 * - 字符集：GB2312 全部 6763 个汉字 + 全角符号 + ASCII + 常用中文标点；Regular / Bold 两档，各约 1.1MB（woff2）。
 *   取舍：完整字体每档 10MB 以上、可变字体约 20MB；GB2312 覆盖日常简体中文，生僻字会回退到系统字体。
 * - 加载方式：字体文件随 kit 源码打包（webpack / esbuild 都把 woff2 当文件资源），
 *   不依赖项目 public/、不依赖网络、不依赖本机是否装了中文字体，三处打包（出片、截帧自检、实时预览）一致。
 * - 引入 `@fengmotion/kit` 时自动开始加载，并用 delayRender 挡住截帧，直到字体就绪。
 */
import {useEffect, useState} from 'react'
import {continueRender, delayRender} from 'remotion'
import regularUrl from './fonts/NotoSansSC-Regular.subset.woff2'
import boldUrl from './fonts/NotoSansSC-Bold.subset.woff2'
import {clearMeasureCache} from './measure'

/** 自带字体的字体族名。字重 ≤500 用 Regular，≥600 用 Bold。 */
export const KIT_FONT_FAMILY = 'FengMotion Sans SC'

export type KitFontStatus = 'idle' | 'loading' | 'loaded' | 'error'

let status: KitFontStatus = 'idle'
let lastError: string | null = null
let pending: Promise<void> | null = null

/**
 * 加载自带中文字体（只加载一次，重复调用返回同一个 Promise）。
 * 失败时不会阻断渲染（文字回退到系统字体），状态可用 kitFontStatus() 查看。
 */
export function loadKitFonts(): Promise<void> {
  if (pending) return pending
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') {
    status = 'error'
    lastError = '当前环境没有 document / FontFace'
    pending = Promise.resolve()
    return pending
  }
  status = 'loading'
  const handle = delayRender('加载 kit 自带中文字体', {timeoutInMilliseconds: 60_000})
  const faces = [
    new FontFace(KIT_FONT_FAMILY, `url(${regularUrl}) format('woff2')`, {weight: '100 549', style: 'normal', display: 'block'}),
    new FontFace(KIT_FONT_FAMILY, `url(${boldUrl}) format('woff2')`, {weight: '550 1000', style: 'normal', display: 'block'}),
  ]
  pending = Promise.all(faces.map((face) => face.load()))
    .then((loaded) => {
      loaded.forEach((face) => document.fonts.add(face))
      /* 字体到位前若有人测过字宽，量到的是回退字体，必须作废 */
      clearMeasureCache()
      status = 'loaded'
    })
    .catch((error: unknown) => {
      status = 'error'
      lastError = error instanceof Error ? error.message : String(error)
      console.warn(`[@fengmotion/kit] 自带中文字体加载失败，回退到系统字体：${lastError}`)
    })
    .finally(() => continueRender(handle))
  return pending
}

/** 字体加载状态（排查用）。 */
export function kitFontStatus(): {status: KitFontStatus; error: string | null} {
  return {status, error: lastError}
}

/**
 * 组件内等待字体就绪：返回 true 之前不要测量文字宽度（测量结果会被缓存，字体没到就测会一直错）。
 * 未就绪时自己再挂一个 delayRender，保证字体到位后的那次重渲染被截进画面。
 */
export function useKitFontsReady(): boolean {
  const [ready, setReady] = useState(() => status === 'loaded' || status === 'error')
  const [handle] = useState(() => (ready ? null : delayRender('等待 kit 字体后排版')))
  useEffect(() => {
    if (ready) return
    let alive = true
    loadKitFonts().then(() => { if (alive) setReady(true) })
    return () => { alive = false }
  }, [ready])
  useEffect(() => {
    if (ready && handle !== null) continueRender(handle)
  }, [ready, handle])
  return ready
}
