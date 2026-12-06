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
  let roundAiIndices: number[] = []
  const closeRound = () => {
    if (!currentUser) return
    const turn = turnOf(currentUser.id)
    if (roundAiIndices.length === 0) {
      if (turn && (turn.running || turn.reply || turn.outcome)) {
        items.push({ kind: 'ai', key: turnKey(currentUser.id), m: synth(turn, currentUser), userMessageId: currentUser.id, turn, synthetic: true })
      }
      return
    }
    if (turn?.running) {
      /* 重试同一条用户消息且此前已有失败/停止记录：保留历史记录不动（turn=null），在末尾追加新的运行中条目。 */
      for (const idx of roundAiIndices) {
        const entry = items[idx]
        if (entry?.kind === 'ai') entry.turn = null
      }
      items.push({
        kind: 'ai',
        key: `${turnKey(currentUser.id)}:run:${turn.requestId}`,
        m: synth(turn, currentUser),
        userMessageId: currentUser.id,
        turn,
        synthetic: true,
      })
      return
    }
    /* 同一轮有多条历史回复（例如旧失败 + 新成功）：只把最新回合状态挂到最后一条回复上，旧记录保持自身落库状态。 */
    if (roundAiIndices.length > 1) {
      for (let i = 0; i < roundAiIndices.length - 1; i += 1) {
        const entry = items[roundAiIndices[i]]
        if (entry?.kind === 'ai') entry.turn = null
      }
    }
  }
  for (const m of messages) {
    if (m.role === 'user') {
      closeRound()
      currentUser = m
      roundAiIndices = []
      items.push({ kind: 'user', key: m.id, m })
      continue
    }
    /* 一轮的第一条 AI 回复占用这一轮的 key；同一轮若还有更多回复（重试、补存、旧数据），按自己的 id */
    const owner = currentUser && (!m.taskId || m.taskId === currentUser.id) ? currentUser.id : (m.taskId ?? null)
    const first = Boolean(currentUser && owner === currentUser.id && roundAiIndices.length === 0)
    const turn = owner ? turnOf(owner) : null
    const pushedIndex = items.length
    items.push({ kind: 'ai', key: first && owner ? turnKey(owner) : m.id, m, userMessageId: owner, turn, synthetic: false })
    if (currentUser && owner === currentUser.id) roundAiIndices.push(pushedIndex)
  }
  closeRound()
  return items
}
