/**
 * 轻提示 —— 全应用一套。
 *
 * 为什么不让各视图自己 setState 弹一条：素材库和外壳各弹各的，同一时刻会出现
 * 两条 toast 叠在一起（实测：素材库那条盖住了「当前没有打开的对话」这条，
 * 于是用户点了没反应、也没有任何解释）。收成一条总线，谁都能发，只有一处渲染。
 *
 * 可撤销 / 待用户点击执行的操作（加入 / 移出待发送、收藏、删除片段、移至项目）带上 action：
 *   toast('已加入待发送', { action: { label: '撤销', run: () => remove(id) } })
 *
 * 全站通知定位规范：
 * - 纯响应反馈弹窗（无 action）统一显示在界面中上方（top-center），便于查看操作响应细节；
 * - 需等待用户点击执行的通知（带 action 或显式 placement: 'bottom-right'）统一显示在界面右下侧（bottom-right）。
 */
const EVENT = 'fm-toast'
const DISMISS_EVENT = 'fm-toast-dismiss'

export type ToastPlacement = 'top-center' | 'bottom-right'

export interface ToastAction {
  label: string
  run: () => void
}

export interface ToastOptions {
  action?: ToastAction
  /** 停留毫秒数；默认随文字长度调整，带操作至少 6 秒。 */
  duration?: number
  /** 显式覆盖定位；缺省时纯响应走 top-center，带可执行按钮走 bottom-right。 */
  placement?: ToastPlacement
}

export interface ToastMessage extends ToastOptions {
  id: number
  text: string
}

let seq = 0

export function toast(text: string, options: ToastOptions = {}): number {
  const detail: ToastMessage = { id: ++seq, text, ...options }
  window.dispatchEvent(new CustomEvent<ToastMessage>(EVENT, { detail }))
  return detail.id
}

export function dismissToast(id: number) {
  window.dispatchEvent(new CustomEvent<{ id: number }>(DISMISS_EVENT, { detail: { id } }))
}

export function toastDuration(msg: ToastMessage): number {
  return msg.duration ?? Math.max(msg.action ? 6000 : 3200, Math.min(10000, msg.text.length * 110))
}

export function toastPlacement(msg: Pick<ToastMessage, 'action' | 'placement'>): ToastPlacement {
  if (msg.placement) return msg.placement
  return msg.action ? 'bottom-right' : 'top-center'
}

export function onToast(handler: (msg: ToastMessage) => void) {
  const listener = (e: Event) => handler((e as CustomEvent<ToastMessage>).detail)
  window.addEventListener(EVENT, listener)
  return () => window.removeEventListener(EVENT, listener)
}

export function onToastDismiss(handler: (id: number) => void) {
  const listener = (e: Event) => handler((e as CustomEvent<{ id: number }>).detail.id)
  window.addEventListener(DISMISS_EVENT, listener)
  return () => window.removeEventListener(DISMISS_EVENT, listener)
}
