/** Prepare a real project session without sending a message or starting an Agent. */
export async function prepareCreationEntry(input: {
  projectId: string | null
  title?: string
}, deps: {
  createProject: () => Promise<{ id: string }>
  createSession: (input: { projectId: string; firstText?: string }) => Promise<{ session: { id: string; projectId: string | null; origin?: string } | null; error: string | null }>
  onProjectReady?: (id: string) => void
}) {
  const projectId = input.projectId ?? (await deps.createProject()).id
  deps.onProjectReady?.(projectId)
  const { session, error } = await deps.createSession({ projectId, firstText: input.title })
  if (error || !session || session.origin !== 'server' || session.projectId !== projectId) {
    throw new Error(error || '项目会话尚未保存，请重试。输入内容仍保留。')
  }
  return { projectId, sessionId: session.id }
}

/**
 * 单飞包装：上一次还没结束时再调用，直接拿到同一个 Promise，不会再创建一次。
 *
 * <p>「开始创作」连点两下时，靠 state（如 projectPending）拦不住：两次点击落在同一帧，
 * 第二次读到的仍是旧值，于是建出两个项目 / 两条会话。这里用闭包里的在途 Promise 兜底，
 * 结束（成功或失败）后才放行下一次 —— 失败可以重试。</p>
 */
export function singleFlightEntry<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  let inflight: Promise<R> | null = null
  return (...args: A) => {
    if (inflight) return inflight
    const run = fn(...args)
    inflight = run
    const release = () => { if (inflight === run) inflight = null }
    run.then(release, release)
    return run
  }
}

/** Write the initial brief only on explicit creation submission, never on discussion. */
export async function ensureCreationContext(projectId: string, text: string, api: {
  state: (id: string) => Promise<{ initialized: boolean }>
  init: (id: string, text: string) => Promise<unknown>
}) {
  if (!(await api.state(projectId)).initialized) await api.init(projectId, text)
}
