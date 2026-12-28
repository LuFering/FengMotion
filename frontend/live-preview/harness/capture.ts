/**
 * 截取实时画面的当前帧（工作台「引用当前帧」「框选」用）。
 *
 * <p>实时画面是页面元素，不是视频，没有现成的像素。做法：把画面节点连同计算后的样式克隆进
 * SVG foreignObject，按画面原尺寸（composition 宽高）画到 canvas 上再导出 JPEG。
 * 图片、视频元素先换成同源 data URL；能读到的同源 @font-face 内联进去，读不到的字体按系统字体回退。</p>
 *
 * <p>新增能力，向后兼容：旧版工作台不发 capture 命令，这里就不会运行。</p>
 */
import { CANVAS_ATTR } from './bridge'

const MAX_SIDE = 1600

function toDataUrl(el: HTMLImageElement | HTMLVideoElement): string | null {
  try {
    const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth
    const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight
    if (!w || !h) return null
    const c = document.createElement('canvas')
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
    c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale))
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(el, 0, 0, c.width, c.height)
    return c.toDataURL('image/png')
  } catch { return null }
}

/** 逐个元素写入计算样式；替换成图片的节点返回新节点 */
function cloneWithStyles(src: Element): Node {
  if (src instanceof HTMLVideoElement || (src instanceof HTMLImageElement && !src.src.startsWith('data:'))) {
    const img = document.createElement('img')
    const url = toDataUrl(src)
    if (!url) throw new Error('无法读取媒体像素')
    img.src = url
    copyStyle(src, img)
    return img
  }
  const dst = src.cloneNode(false) as Element
  copyStyle(src, dst)
  for (const child of Array.from(src.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const tag = (child as Element).tagName
      if (tag === 'SCRIPT' || tag === 'STYLE') continue
      dst.appendChild(cloneWithStyles(child as Element))
    } else if (child.nodeType === Node.TEXT_NODE) dst.appendChild(child.cloneNode(false))
  }
  return dst
}

function copyStyle(src: Element, dst: Element) {
  const cs = getComputedStyle(src)
  if (/url\((?!["']?data:)/.test(cs.backgroundImage) || (cs.backdropFilter && cs.backdropFilter !== 'none')) {
    throw new Error('画面包含需要精确取帧的外部资源或滤镜')
  }
  let text = ''
  for (let i = 0; i < cs.length; i++) {
    const p = cs[i]
    if (p.startsWith('transition') || p.startsWith('animation')) continue
    text += `${p}:${cs.getPropertyValue(p)};`
  }
  dst.setAttribute('style', text)
}

let fontCss: Promise<string> | null = null
/** 同源样式表里的 @font-face：字体文件换成 data URL；跨域或读不到的跳过 */
function embeddedFonts(): Promise<string> {
  fontCss ??= (async () => {
    const rules: string[] = []
    for (const sheet of Array.from(document.styleSheets)) {
      let list: CSSRuleList
      try { list = sheet.cssRules } catch { continue }
      for (const rule of Array.from(list)) if (rule instanceof CSSFontFaceRule) rules.push(rule.cssText)
    }
    const out: string[] = []
    for (const css of rules) {
      let text = css
      for (const m of css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
        try {
          const url = new URL(m[2], document.baseURI)
          if (url.origin !== location.origin) continue
          const blob = await (await fetch(url)).blob()
          const data = await new Promise<string>((resolve, reject) => {
            const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(blob)
          })
          text = text.replace(m[0], `url("${data}")`)
        } catch { /* 读不到就用回退字体 */ }
      }
      out.push(text)
    }
    return out.join('\n')
  })()
  return fontCss
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))

export interface CaptureOutcome { ok: true; image: string; width: number; height: number }
export interface CaptureFailure { ok: false; message: string; requiresSourceFrame?: boolean }

/** 把画面节点截成 JPEG；width / height 是画面原尺寸（视频像素），图片本身可能按长边 1600 缩小 */
export async function captureCanvas(width: number, height: number): Promise<CaptureOutcome | CaptureFailure> {
  const controller = new AbortController()
  const fallback = (message: string): CaptureFailure => ({ ok: false, message, requiresSourceFrame: true })
  const timer = window.setTimeout(() => controller.abort(), 3000)
  const timeout = new Promise<CaptureFailure>(resolve => {
    controller.signal.addEventListener('abort', () => resolve(fallback('画面解码超时')), { once: true })
  })
  const capture = async (): Promise<CaptureOutcome | CaptureFailure> => {
    await nextFrame(); await nextFrame()
    const root = document.querySelector(`[${CANVAS_ATTR}]`)
    if (!root) return fallback('找不到画面节点')
    // getContext 探测会改变尚未初始化的画布。所有 canvas（含 WebGL）都交给后台。
    if (root.querySelector('iframe, canvas, foreignObject, svg image') || root.querySelectorAll('*').length > 250) {
      return fallback('复杂画面需要从当前工作稿精确取帧')
    }
    await document.fonts?.ready
    controller.signal.throwIfAborted()
    const clone = cloneWithStyles(root) as HTMLElement
    /* 画面节点在播放器里被整体缩放；克隆按原尺寸摆，去掉外层的缩放与定位 */
    clone.style.position = 'absolute'
    clone.style.left = '0'; clone.style.top = '0'
    clone.style.width = `${width}px`; clone.style.height = `${height}px`
    clone.style.transform = 'none'
    const fonts = await embeddedFonts()
    controller.signal.throwIfAborted()
    const body = new XMLSerializer().serializeToString(clone)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">`
      + `<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${width}px;height:${height}px;overflow:hidden">`
      + (fonts ? `<style>${fonts.replace(/</g, '\\3c ')}</style>` : '')
      + `${body}</div></foreignObject></svg>`
    const img = new Image()
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
    await img.decode()
    controller.signal.throwIfAborted()
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return fallback('无法创建画布')
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { ok: true, image: canvas.toDataURL('image/jpeg', 0.85), width, height }
  }
  try {
    return await Promise.race([capture(), timeout])
  } catch (error) {
    return fallback(error instanceof Error ? error.message : String(error))
  } finally {
    window.clearTimeout(timer)
  }
}
