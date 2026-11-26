import { turnKey, type CreationTurn } from '@/features/chat/model/creationTurn'

/**
 * 对话线程的条目编排（对话页与工作台左栏共用）。
 *
 * <p>一轮 = 一条用户消息 + 它的 AI 回复。创作任务回合在回复落库之前没有 AI 消息，
 * 这里按任务合成一条「运行中」的 AI 条目；回复读回后由真实消息接替，
 * key 都是 {@link turnKey}，React 认作同一条 —— 原地过渡，不追加第二条、不重挂载。</p>
 */

export interface ThreadMessageLike {
  id: string
  role: 'user' | 'ai'
  text: string
  taskId?: string
  at?: number
  streaming?: boolean
}

export type ThreadItem<M extends ThreadMessageLike> =
  | { kind: 'user'; key: string; m: M }
  | { kind: 'ai'; key: string; m: M; userMessageId: string | null; turn: CreationTurn | null; synthetic: boolean }

export function buildThreadItems<M extends ThreadMessageLike>(
  messages: M[],
  turnOf: (userMessageId: string | undefined) => CreationTurn | null,
  synth: (turn: CreationTurn, user: M) => M,
): ThreadItem<M>[] {
  const items: ThreadItem<M>[] = []
  let currentUser: M | null = null
  let answered = false
  const closeRound = () => {
    if (!currentUser || answered) return
    const turn = turnOf(currentUser.id)
    if (turn && (turn.running || turn.reply || turn.outcome)) {
      items.push({ kind: 'ai', key: turnKey(currentUser.id), m: synth(turn, currentUser), userMessageId: currentUser.id, turn, synthetic: true })
    }
  }
  for (const m of messages) {
    if (m.role === 'user') {
      closeRound()
      currentUser = m
      answered = false
      items.push({ kind: 'user', key: m.id, m })
      continue
    }
    /* 一轮的第一条 AI 回复占用这一轮的 key；同一轮若还有更多回复（补存、旧数据），按自己的 id */
    const owner = currentUser && (!m.taskId || m.taskId === currentUser.id) ? currentUser.id : (m.taskId ?? null)
    const first = Boolean(currentUser && owner === currentUser.id && !answered)
    const turn = owner ? turnOf(owner) : null
    items.push({ kind: 'ai', key: first && owner ? turnKey(owner) : m.id, m, userMessageId: owner, turn, synthetic: false })
    if (first) answered = true
  }
  closeRound()
  return items
}
