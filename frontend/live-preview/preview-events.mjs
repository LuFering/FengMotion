// 作为预览页的独立脚本加载，不能依赖可能尚未编译成功的工程入口。
const version = Number(document.currentScript.dataset.version)
const events = new EventSource('/events')
const post = (type, message) => window.parent.postMessage({ fm: 'live', type, message }, '*')
let disconnectTimer

function close() {
  clearTimeout(disconnectTimer)
  events.close()
}

function reload() {
  close()
  const event = new Event('fm-before-reload')
  window.dispatchEvent(event)
  const replace = (image) => {
    post('reloading', image)
    window.location.reload()
  }
  if (!event.snapshot) return replace()
  // 复杂场景可能无法用 DOM 取帧。刷新不依赖截图成功。
  void Promise.race([event.snapshot, new Promise(resolve => setTimeout(resolve, 180))]).then(replace, () => replace())
}

events.addEventListener('hello', (event) => {
  clearTimeout(disconnectTimer)
  disconnectTimer = undefined
  const data = JSON.parse(event.data)
  // 加载页面到订阅之间，或短暂断线期间，可能错过 reload。
  if (data.version !== version) return reload()
  post('build-error', data.error)
})
events.addEventListener('build-error', (event) => post('build-error', JSON.parse(event.data).message))
events.addEventListener('reload', (event) => {
  // 没有可运行的构建时，仅替换 public 文件不能解除编译错误。
  if (JSON.parse(event.data).version > 0) reload()
})
events.addEventListener('error', () => {
  // EventSource 会自行重连。短暂波动保留当前播放器，持续断开才交还工作台。
  disconnectTimer ??= setTimeout(() => {
    close()
    post('disconnected')
  }, 5000)
})
window.addEventListener('pagehide', close, { once: true })
