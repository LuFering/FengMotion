/**
 * 包装层对官方输入框的两处覆盖（官方包没有对应的挂载参数，只能挂载后在 Shadow DOM 里改）：
 *
 * 1. **隐藏「请求批准」权限下拉**（R5 F3-5）：官方挂载桥的 `getPermissionPresetVisibility`
 *    写死三项全开，下拉总会出现；而后端不消费 `permission`，它是假控件。
 *    按官方文案（请求批准 / 替我审批 / 完全访问）识别触发按钮并隐藏其独占的外层。
 * 2. **占位词随模式**（契约 §12.1）：官方 `placeholder` 写死「尽管问...」，同时用于
 *    textarea 的 placeholder / aria-label 与空态镜像层文字，三处一起换。
 *
 * 由 MutationObserver 反复调用：每处写入前先比对，写过一次后不再触发新的变更，不会自激。
 */
export const OFFICIAL_PLACEHOLDER = '尽管问...'
const PERMISSION_LABELS = new Set(['请求批准', '替我审批', '完全访问', '完全访问权限'])

/** 官方「+」的识别：它的 aria-label 是官方词条 composer.addMenu.hoverLabel（「添加文件」）。 */
export const OFFICIAL_ADD_SELECTOR = '.composer-primary-tools button[aria-label="添加文件"]'

/** 官方模型触发钮的识别。 */
export const OFFICIAL_MODEL_SELECTOR = '.fm-model-trigger'

/**
 * 3. **官方「+」让位**（R5 F4-1）：官方「+」只会点开本机文件选择，包装层不读它的附件。
 *    调用方给了自己的菜单项时，用样式把它设为 visibility:hidden（占位保留，工具条不跳），
 *    由包装层在同一坐标画自己的「+」。用样式表而不是行内样式：官方重渲染会重建按钮节点。
 *
 * @returns 官方「+」相对 host 的位置；找不到或不可见尺寸时为 null
 */
export function setCustomAddButton(shadow: ShadowRoot, host: HTMLElement, enabled: boolean): { left: number; top: number } | null {
  const existing = shadow.querySelector('style[data-lbx-hide-add]')
  if (!enabled) { existing?.remove(); return null }
  if (!existing) {
    const el = document.createElement('style')
    el.setAttribute('data-lbx-hide-add', '')
    el.textContent = `${OFFICIAL_ADD_SELECTOR}{visibility:hidden!important;pointer-events:none!important}`
    shadow.appendChild(el)
  }
  const btn = shadow.querySelector(OFFICIAL_ADD_SELECTOR) as HTMLElement | null
  if (!btn) return null
  const rect = btn.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  const base = host.getBoundingClientRect()
  return { left: rect.left - base.left, top: rect.top - base.top }
}

/**
 * 4. **官方模型触发钮让位**：预打包官方控件内写死了 5 档假强度且无搜索/ACP 懒加载能力，
 *    调用方传入 React 共享 `modelPicker` 时，让官方触发钮原位隐藏（保留布局占位），
 *    由包装层在相同位置挂载共享 React 控件，不修改预打包产物。
 */
export function setCustomModelButton(
  shadow: ShadowRoot,
  host: HTMLElement,
  enabled: boolean,
): { left: number; top: number; right: number; width: number; height: number } | null {
  const existing = shadow.querySelector('style[data-lbx-hide-model]')
  if (!enabled) { existing?.remove(); return null }
  if (!existing) {
    const el = document.createElement('style')
    el.setAttribute('data-lbx-hide-model', '')
    el.textContent = `${OFFICIAL_MODEL_SELECTOR}{visibility:hidden!important;pointer-events:none!important}`
    shadow.appendChild(el)
  }
  const btn = shadow.querySelector(OFFICIAL_MODEL_SELECTOR) as HTMLElement | null
  if (!btn) return null
  const rect = btn.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  const base = host.getBoundingClientRect()
  return {
    left: rect.left - base.left,
    top: rect.top - base.top,
    right: base.right - rect.right,
    width: rect.width,
    height: rect.height,
  }
}

export function composerShadowOf(host: HTMLElement | null | undefined): ShadowRoot | null {
  const surface = host?.querySelector('[data-motion-surface]') as HTMLElement | null
  return surface?.shadowRoot ?? null
}

export function applyComposerOverrides(shadow: ShadowRoot, placeholder: string | undefined): void {
  if (placeholder) {
    const ta = shadow.querySelector('textarea.composer-textarea') as HTMLTextAreaElement | null
    if (ta) {
      if (ta.placeholder !== placeholder) ta.placeholder = placeholder
      if (ta.getAttribute('aria-label') !== placeholder) ta.setAttribute('aria-label', placeholder)
    }
    shadow.querySelectorAll<HTMLElement>('span.text-gray-400').forEach((el) => {
      const text = el.textContent ?? ''
      if (text !== OFFICIAL_PLACEHOLDER && el.dataset.fmPlaceholder !== '1') return
      el.dataset.fmPlaceholder = '1'
      if (text !== placeholder) el.textContent = placeholder
    })
  }
  shadow.querySelectorAll<HTMLButtonElement>('button').forEach((btn) => {
    if (!PERMISSION_LABELS.has((btn.textContent ?? '').trim())) return
    /* 向上最多三层，只收「只装着这一个按钮」的外层：不能把整条工具栏一起藏掉 */
    let el: HTMLElement = btn
    for (let i = 0; i < 3; i++) {
      const parent = el.parentElement
      if (!parent || parent.querySelectorAll('button').length !== 1 || parent.querySelector('textarea')) break
      el = parent
    }
    if (el.dataset.fmHidden === '1') return
    el.dataset.fmHidden = '1'
    el.style.display = 'none'
    el.setAttribute('aria-hidden', 'true')
  })
  // 模型触发钮内置 Base UI HoverCard，同时内部模型名 span 仍带有原生 title；
  // 移除 Shadow DOM 内按钮与子元素的原生 title，避免悬停时出现两份重复提示。
  shadow.querySelectorAll<HTMLElement>('.fm-model-trigger, .fm-model-square').forEach((btn) => {
    if (btn.hasAttribute('title')) btn.removeAttribute('title')
    btn.querySelectorAll<HTMLElement>('[title]').forEach((child) => {
      child.removeAttribute('title')
    })
  })
}
