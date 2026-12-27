/**
 * 截取实时画面的当前帧（工作台「引用当前帧」「框选」用）。
 *
 * <p>实时画面是页面元素，不是视频，没有现成的像素。做法：把画面节点连同计算后的样式克隆进
 * SVG foreignObject，按画面原尺寸（composition 宽高）画到 canvas 上再导出 JPEG。
 * 图片、canvas、视频元素先换成同源 data URL；能读到的同源 @font-face 内联进去，读不到的字体按系统字体回退。</p>
 *
 * <p>新增能力，向后兼容：旧版工作台不发 capture 命令，这里就不会运行。</p>
 */
import { CANVAS_ATTR } from './bridge'

const MAX_SIDE = 1600

function toDataUrl(el: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, limit = Infinity): string | null {
  try {
    if (el instanceof HTMLCanvasElement && !Number.isFinite(limit)) return el.toDataURL('image/png')
    const w = el instanceof HTMLVideoElement ? el.videoWidth : el instanceof HTMLCanvasElement ? el.width : el.naturalWidth
    const h = el instanceof HTMLVideoElement ? el.videoHeight : el instanceof HTMLCanvasElement ? el.height : el.naturalHeight
    if (!w || !h) return null
    const c = document.createElement('canvas')
    const scale = Math.min(1, limit / Math.max(w, h))
    c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale))
    c.getContext('2d')?.drawImage(el, 0, 0, c.width, c.height)
    return c.toDataURL('image/png')
  } catch { return null }
}

/** 逐个元素写入计算样式；替换成图片的节点返回新节点 */
function cloneWithStyles(src: Element, limit = Infinity): Node {
  if (src instanceof HTMLCanvasElement || src instanceof HTMLVideoElement || (src instanceof HTMLImageElement && !src.src.startsWith('data:'))) {
    const img = document.createElement('img')
    const url = toDataUrl(src, limit)
    if (url) img.src = url
    copyStyle(src, img)
    return img
  }
  if (Number.isFinite(limit) && src instanceof SVGSVGElement) {
    // 保留 SVG 自身坐标、渐变和路径。逐条复制几百项计算样式会让一帧膨胀到数十 MB。
    const svg = src.cloneNode(true) as SVGSVGElement
    svg.querySelectorAll('script, foreignObject, image').forEach(el => el.remove())
    copyStyle(src, svg)
    return svg
  }
  const dst = src.cloneNode(false) as Element
  copyStyle(src, dst)
  for (const child of Array.from(src.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const tag = (child as Element).tagName
      if (tag === 'SCRIPT' || tag === 'STYLE') continue
      dst.appendChild(cloneWithStyles(child as Element, limit))
    } else if (child.nodeType === Node.TEXT_NODE) dst.appendChild(child.cloneNode(false))
  }
  return dst
}

function copyStyle(src: Element, dst: Element) {
  const cs = getComputedStyle(src)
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
  const root = document.querySelector(`[${CANVAS_ATTR}]`)
  if (!root) return { ok: false, message: '找不到画面节点' }
  if (root.querySelector('iframe[data-fengmotion-native-film]')) {
    return { ok: false, message: '原生画面需要从当前工作稿精确取帧', requiresSourceFrame: true }
  }
  /* 等画面按新的帧画完；字体加载完再截，免得截到回退字体的那一瞬 */
  await nextFrame(); await nextFrame()
  try { await document.fonts?.ready } catch { /* 忽略 */ }
  try {
    const clone = cloneWithStyles(root) as HTMLElement
    /* 画面节点在播放器里被整体缩放；克隆按原尺寸摆，去掉外层的缩放与定位 */
    clone.style.position = 'absolute'
    clone.style.left = '0'; clone.style.top = '0'
    clone.style.width = `${width}px`; clone.style.height = `${height}px`
    clone.style.transform = 'none'
    const fonts = await embeddedFonts()
    const body = new XMLSerializer().serializeToString(clone)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">`
      + `<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${width}px;height:${height}px;overflow:hidden">`
      + (fonts ? `<style>${fonts.replace(/</g, '\\3c ')}</style>` : '')
      + `${body}</div></foreignObject></svg>`
    const img = new Image()
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
    await img.decode()
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, message: '无法创建画布' }
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { ok: true, image: canvas.toDataURL('image/jpeg', 0.85), width, height }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

/** 只克隆这个片段的绘制子树，不从整片截取。透明、过于复杂或无法读取时保留文字轨。 */
export async function captureLayer(node: HTMLElement): Promise<string | undefined> {
  try {
    const width = node.offsetWidth, height = node.offsetHeight
    if (!width || !height || node.querySelector('iframe') || node.querySelectorAll('*:not(svg *)').length > 500) return
    const clone = cloneWithStyles(node, 256) as HTMLElement
    Object.assign(clone.style, { position: 'absolute', inset: '0', transform: 'none', width: width + 'px', height: height + 'px' })
    const body = new XMLSerializer().serializeToString(clone)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="72" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:100%;height:100%">${body}</div></foreignObject></svg>`
    const image = new Image()
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 128; canvas.height = 72
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(image, 0, 0)
    const rgba = ctx.getImageData(0, 0, 128, 72).data
    // 去掉大面积透明边距，让飞鸟等小主体在小尺寸下仍能看清。
    let x0 = 128, y0 = 72, x1 = -1, y1 = -1
    for (let y = 0; y < 72; y++) for (let x = 0; x < 128; x++) {
      if (rgba[(y * 128 + x) * 4 + 3] < 4) continue
      x0 = Math.min(x0, x); x1 = Math.max(x1, x)
      y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    if (x1 < x0) return
    const pixels = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1)
    canvas.width = pixels.width; canvas.height = pixels.height
    ctx.putImageData(pixels, 0, 0)
    return canvas.toDataURL('image/png')
  } catch { /* 跨域或解码失败 */ }
}
