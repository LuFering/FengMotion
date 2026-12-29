import './index.css'
import { bootstrap } from './app/launch/bootstrap'

function syncWindowActivity() {
  const root = document.documentElement
  const inactive = document.hidden || !document.hasFocus()
  if (inactive === (root.dataset.windowInactive === 'true')) return
  if (inactive) root.dataset.windowInactive = 'true'
  else delete root.dataset.windowInactive
  window.dispatchEvent(new Event('fm-window-activity'))
}

window.addEventListener('blur', syncWindowActivity)
window.addEventListener('focus', syncWindowActivity)
document.addEventListener('visibilitychange', syncWindowActivity)
syncWindowActivity()

bootstrap(document.getElementById('root')!)
