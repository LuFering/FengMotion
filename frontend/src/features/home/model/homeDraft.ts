/**
 * 首页草稿：离开首页再回来（草稿往返），输入、附件与所选项目仍在。
 *
 * <p>首页一离开就卸载，状态都在组件里，切到别的页面再回来草稿就没了。这里把草稿记在模块内存里
 * （附件是 File，只能留在内存）；文字和所选项目另存一份 sessionStorage，刷新本页也还在。
 * 只有发送成功（已交给对话页）才清空；发送失败、引擎未接入、排队等待都不动它。</p>
 */
const STORAGE_KEY = 'fengmotion:home-draft'

export interface HomeDraft<A> {
  text: string
  attachments: A[]
  workdirPath: string | null
}

let memory: HomeDraft<unknown> | null = null

/* 只选了项目、没有文字和附件不算草稿：首页照旧从「未选择」开始（见 Home 里工作目录的说明） */
const isBlank = (draft: HomeDraft<unknown>) => !draft.text.trim() && !draft.attachments.length

export function readHomeDraft<A>(): HomeDraft<A> {
  if (memory) return memory as HomeDraft<A>
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    const saved = raw ? JSON.parse(raw) as { text?: unknown; workdirPath?: unknown } | null : null
    if (saved) {
      return {
        text: typeof saved.text === 'string' ? saved.text : '',
        attachments: [],
        workdirPath: typeof saved.workdirPath === 'string' ? saved.workdirPath : null,
      }
    }
  } catch { /* 读不了就从空草稿开始 */ }
  return { text: '', attachments: [], workdirPath: null }
}

export function writeHomeDraft<A>(draft: HomeDraft<A>): void {
  if (isBlank(draft)) { clearHomeDraft(); return }
  memory = draft
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ text: draft.text, workdirPath: draft.workdirPath }))
  } catch { /* 存不了仍有内存那份 */ }
}

export function clearHomeDraft(): void {
  memory = null
  try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* 忽略 */ }
}
