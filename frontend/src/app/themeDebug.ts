/**
 * 主题调试接口（仅开发构建）—— 给自动化/AI 做三主题验收用的唯一编程入口。
 *
 * 背景：应用只有设置界面能切主题，验收脚本曾现编 `window.__setTheme` / `window.__audit`，
 * 调用失败后读到的一直是当前主题的值，三次读数相同却被当成「主题没生效」。
 * 这里给出固定契约：
 *
 *   window.__fengmotionTheme.list()          → ['dark', 'light', 'tactile']
 *   window.__fengmotionTheme.get()           → 当前 <html data-theme> 的值
 *   await window.__fengmotionTheme.set(id)   → 走与设置界面相同的 changeTheme；
 *                                              等 data-theme 真正落地后返回，超时抛错
 *   window.__fengmotionTheme.audit(selector) → 读取选中元素的关键计算样式，附带当前主题
 *
 * 生产构建不挂载（见 App.tsx 中的 import.meta.env.DEV 判断）。
 */
import type { ThemeId } from '@/features/settings/model/settings-model'

export const THEME_IDS: readonly ThemeId[] = ['dark', 'light', 'tactile']

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value)
}

export interface ThemeAuditEntry {
  selector: string
  index: number
  color: string
  backgroundColor: string
  borderColor: string
}

export interface ThemeAuditResult {
  theme: string | null
  colorScheme: string
  /** `dark:` 变体是否会生效（祖先带 data-theme="dark" 或 .dark） */
  darkVariantActive: boolean
  entries: ThemeAuditEntry[]
}

export interface ThemeDebugApi {
  list(): ThemeId[]
  get(): string | null
  set(theme: ThemeId, options?: { timeoutMs?: number }): Promise<ThemeId>
  audit(selector?: string, limit?: number): ThemeAuditResult
}

declare global {
  interface Window {
    __fengmotionTheme?: ThemeDebugApi
  }
}

/** 轮询间隔。故意用 setTimeout 而不是 requestAnimationFrame：
    自动化预览/后台标签里 rAF 可能完全不触发，会让 set() 永远挂起（2026-11-24 实测）。 */
const POLL_MS = 16

/** 等到 <html data-theme> 等于目标值，再多等一拍让样式生效；超时抛错。 */
export function waitForTheme(
  doc: Document,
  theme: ThemeId,
  timeoutMs = 2000,
): Promise<ThemeId> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      if (doc.documentElement.getAttribute('data-theme') === theme) {
        setTimeout(() => resolve(theme), POLL_MS)
        return
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`主题未在 ${timeoutMs}ms 内切换到 ${theme}（当前 ${doc.documentElement.getAttribute('data-theme')}）`))
        return
      }
      setTimeout(tick, POLL_MS)
    }
    tick()
  })
}

export function createThemeDebugApi(doc: Document, changeTheme: (theme: ThemeId) => void): ThemeDebugApi {
  return {
    list: () => [...THEME_IDS],
    get: () => doc.documentElement.getAttribute('data-theme'),
    set: (theme, options) => {
      if (!isThemeId(theme)) {
        return Promise.reject(new Error(`未知主题 ${String(theme)}，可选：${THEME_IDS.join(' / ')}`))
      }
      changeTheme(theme)
      return waitForTheme(doc, theme, options?.timeoutMs)
    },
    audit: (selector = 'button', limit = 20) => {
      const view = doc.defaultView
      const html = doc.documentElement
      const entries: ThemeAuditEntry[] = []
      doc.querySelectorAll(selector).forEach((el, index) => {
        if (index >= limit || !view) return
        const cs = view.getComputedStyle(el)
        entries.push({ selector, index, color: cs.color, backgroundColor: cs.backgroundColor, borderColor: cs.borderColor })
      })
      return {
        theme: html.getAttribute('data-theme'),
        colorScheme: view ? view.getComputedStyle(html).colorScheme : '',
        darkVariantActive: html.getAttribute('data-theme') === 'dark' || html.classList.contains('dark'),
        entries,
      }
    },
  }
}

/** 挂到 window；返回卸载函数。 */
export function installThemeDebug(changeTheme: (theme: ThemeId) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const api = createThemeDebugApi(document, changeTheme)
  window.__fengmotionTheme = api
  return () => {
    if (window.__fengmotionTheme === api) delete window.__fengmotionTheme
  }
}
