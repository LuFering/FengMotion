import { getLocalTimePhase } from './localTimePhase'

export const SCENES = {
  mist: '山间晨雾',
  leaves: '林间窗光',
  bamboo: '庭前竹影',
  water: '湖畔水光',
  blossom: '檐下樱雪',
  snow: '松间初雪',
  rain: '街灯暮雨',
  moon: '月下疏影',
} as const

export type WindowScene = keyof typeof SCENES
export type SceneChoice = 'auto' | WindowScene
const KEY = 'fengmotion:projects:window-scene:v2'

export function loadScene(): SceneChoice {
  try {
    const value = localStorage.getItem(KEY)
    if (value && Object.hasOwn(SCENES, value)) return value as WindowScene
  } catch { /* 存储不可用时跟随本地时间。 */ }
  return 'auto'
}

export function saveScene(choice: SceneChoice) {
  try { localStorage.setItem(KEY, choice) } catch { /* 当前会话仍可切换。 */ }
}

/** 按时段整幅换景，冬日上午留给松间初雪。 */
export function resolveScene(choice: SceneChoice, now: Date): WindowScene {
  if (choice !== 'auto') return choice
  switch (getLocalTimePhase(now)) {
    case 'dawn': return 'mist'
    case 'day': return [11, 0, 1].includes(now.getMonth()) && now.getHours() < 11 ? 'snow' : 'leaves'
    case 'dusk': return 'rain'
    case 'night': return 'moon'
  }
}
