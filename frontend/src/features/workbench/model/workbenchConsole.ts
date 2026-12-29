import { SemIcons, type IconSource } from '@/shared/icons/UiIcon'

/* 常驻页签为对话、编排、文件和版本。保留旧深链及项目要求弹窗入口。 */
export type SideTab = 'chat' | 'sheet' | 'files' | 'versions' | 'brief' | 'task' | 'review' | 'scene' | 'settings' | 'edit'

export type ConsoleTab = 'chat' | 'sheet' | 'files' | 'versions'

export function consoleRoute(tab: SideTab): { tab: ConsoleTab; history: 'versions' | 'task' } {
  if (tab === 'task' || tab === 'review') return { tab: 'versions', history: 'task' }
  return { tab: tab === 'sheet' || tab === 'files' || tab === 'versions' ? tab : 'chat', history: 'versions' }
}

export type ConstraintKey = 'preserveCamera' | 'preserveCaptions' | 'limitToSelection' | 'reuseExistingComponents' | 'preserveOutsideSelection'

export const CONSTRAINT_LABELS: Array<[ConstraintKey, string]> = [
  ['preserveCamera', '保留当前机位运动'],
  ['preserveCaptions', '保留字幕与配音'],
  ['limitToSelection', '不修改其他场景'],
  ['reuseExistingComponents', '尽量复用现有组件'],
  /* 「背景不要动」是文档第 7 节的原话要求。它和「不修改其他场景」不是一回事：
     前者是框选区域之外不动，后者是别的场景不动。只写自由文本没法被程序核对。 */
  ['preserveOutsideSelection', '框选区域外保持不动（背景不要动）'],
]

/** 快捷项。撤销 / 重做（从未接通，永远提示「没有可撤销」）与替换素材（上传未接通）已删除；
    真正的回退是顶栏「更多 › 回到上一版」。 */
export interface QuickAction {
  id: string
  label: string
  icon: IconSource
  prompt?: string
  compare?: boolean
  constraint?: ConstraintKey
}

export const quickActions: QuickAction[] = [
  { id: 'compare', label: '对比版本', icon: SemIcons.swap, compare: true },
  { id: 'camera', label: '锁定机位', icon: SemIcons.settings, constraint: 'preserveCamera' },
  { id: 'captions', label: '保留字幕', icon: SemIcons.check, constraint: 'preserveCaptions' },
  { id: 'duration', label: '调整时长', icon: SemIcons.clock, prompt: '调整当前场景时长。请先询问目标时长。' },
  { id: 'resolution', label: '修改分辨率', icon: SemIcons.settings, prompt: '调整项目分辨率。请先询问目标分辨率。' },
  { id: 'regenerate', label: '重新制作预览', icon: SemIcons.external, prompt: '请重新制作当前修改目标，保留已指定的内容和约束。' },
]

