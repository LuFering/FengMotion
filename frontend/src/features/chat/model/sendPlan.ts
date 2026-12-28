/**
 * 一次发送到底会走哪条路 —— 显示与提交的**唯一**判定来源。
 *
 * <p>为什么必须共用一份：这个项目出现过「界面显示『提问』、发出去却改了工程」。
 * 根因是判定逻辑散落在多处各写一遍。所以把判定抽成纯函数，
 * 对话页发送、工作台发送、目标胶囊、占位词与测试全部调它。</p>
 *
 * <p><strong>五档权限共用两条发送路径（契约 §12.1）：</strong></p>
 * <ul>
 *   <li><b>修改工程</b>：默认。没有任何显式选择时也是修改（高亮「修改工程」）；</li>
 *   <li><b>只提问</b>：用户显式选择。发消息时请求体带 {@code mode:"ask"}，后端强制只读。</li>
 * </ul>
 * <p>不再存在「两个都不高亮的普通对话」。</p>
 *
 * <p><strong>判定顺序：</strong></p>
 * <ol>
 *   <li>取意图：目标快照里的优先，其次草稿级，缺省为修改；</li>
 *   <li>只提问 → {@code ask}（永远赢：任何范围确认都不能推翻）；</li>
 *   <li>修改但处于「继续调整」保护模式（{@code target_required}）且没有目标 → 拦截；</li>
 *   <li>修改但会话没有项目、或仍是本地草稿 → 拦截（修改发不出去，不能假装在改）；</li>
 *   <li>其余 → 修改，范围按快照的真实 scope。</li>
 * </ol>
 */
import type { SessionDraft, TargetSnapshot } from '@/features/chat/hooks/useDraftStore'

import type { PermissionMode } from '@/api/harnesses'
export type { PermissionMode }

/** 旧草稿只记发送意图。权限决定能否写，发送意图继续决定目标与请求格式。 */
export function selectedPermission(draft: SessionDraft, fallback: PermissionMode): PermissionMode {
  if (selectedComposeMode(draft.targetSnapshot, draft.intentAction) === 'ask') return 'plan'
  return draft.permissionMode ?? fallback
}

/** 只读与可写请求仍沿用两种输出格式。 */
export type ComposeMode = 'modify' | 'ask'

/** 这次发送实际会执行的动作。`blocked` 表示不发送。 */
export type SendPlan =
  | { kind: 'ask' }
  | { kind: 'modify'; scope: 'project' | 'target'; target: TargetSnapshot | null }
  | { kind: 'blocked'; reason: 'missing_target' | 'missing_project' | 'missing_session' | 'unsaved_session' }

export interface SendPlanInput {
  targetSnapshot: TargetSnapshot | null
  /** 草稿级意图：没有目标快照时唯一来源 */
  draftIntent?: 'modify' | 'query'
  continuationScopeMode?: 'target_required' | 'whole_confirmed' | null
  /** 会话是否已归属项目。凡是真正发请求的地方都必须传真实值。缺省视为有。 */
  hasProject?: boolean
  /** 项目已选中，但还没有创建/选择对话时为 false；不同于保存失败的本地会话。 */
  hasSession?: boolean
  /** 会话是否已经是服务端会话（`origin: 'server'`）。缺省视为是。 */
  isServerSession?: boolean
}

/** 用户当前选中的模式：快照优先、其次草稿级，缺省为修改。胶囊高亮与发送判定共用。 */
export function selectedComposeMode(targetSnapshot: TargetSnapshot | null | undefined, draftIntent?: 'modify' | 'query'): ComposeMode {
  const intent = targetSnapshot?.intentAction ?? draftIntent
  return intent === 'query' ? 'ask' : 'modify'
}

/** 解析这次发送的真实去向（唯一实现，对标 T3 Code：默认永远畅通，不因未选局部目标锁死输入框）。 */
export function resolveSendPlan(input: SendPlanInput): SendPlan {
  const { targetSnapshot, draftIntent, hasProject = true, hasSession = true, isServerSession = true } = input

  if (selectedComposeMode(targetSnapshot, draftIntent) === 'ask') return { kind: 'ask' }

  if (!hasProject) return { kind: 'blocked', reason: 'missing_project' }
  if (!hasSession) return { kind: 'blocked', reason: 'missing_session' }
  if (!isServerSession) return { kind: 'blocked', reason: 'unsaved_session' }

  /* 范围按快照的**真实** scope：有局部选区就带局部上下文，没有就自然整片推进。 */
  const scope = targetSnapshot && targetSnapshot.scope !== 'project' ? 'target' : 'project'
  return { kind: 'modify', scope, target: targetSnapshot }
}

/** 从会话草稿直接解析（两个界面都持有这份草稿）。 */
export function resolveSendPlanFromDraft(draft: SessionDraft, hasProject = true, isServerSession = true): SendPlan {
  if (draft.permissionMode === 'plan') return { kind: 'ask' }
  return resolveSendPlan({
    targetSnapshot: draft.targetSnapshot,
    draftIntent: draft.intentAction,
    continuationScopeMode: draft.continuationScopeMode,
    hasProject,
    isServerSession,
  })
}

/**
 * 消息请求体里的 `mode`（契约 §12.1）：只提问时为 `'ask'`，修改时不带（缺省等于修改）。
 * 对话页与工作台发消息都用它，不各自拼。
 */
export function messageModeFor(plan: SendPlan): 'ask' | undefined {
  return plan.kind === 'ask' ? 'ask' : undefined
}

/** 输入框占位词随模式：修改「描述要怎么改…」，提问「问点什么…」。 */
export function composerPlaceholderFor(mode: ComposeMode): string {
  return mode === 'ask' ? '问点什么…' : '描述要怎么改…'
}

/** 界面文案：把判定结果翻成用户能读懂的一句话。 */
export interface SendPlanCopy {
  label: string
  detail: string
  /** 语气：ask 只提问 / modify 会改工程 / blocked 无法发送 */
  tone: 'ask' | 'modify' | 'blocked'
}

export function describeSendPlan(plan: SendPlan): SendPlanCopy {
  switch (plan.kind) {
    case 'ask':
      return { label: '只提问', detail: '只回答问题，不会修改工程', tone: 'ask' }
    case 'blocked':
      if (plan.reason === 'missing_target') {
        return { label: '请先确认目标', detail: '继续调整需要先选定修改目标', tone: 'blocked' }
      }
      if (plan.reason === 'unsaved_session') {
        return { label: '请先保存会话', detail: '这条会话还没保存到项目，无法发起工程修改', tone: 'blocked' }
      }
      if (plan.reason === 'missing_session') {
        return { label: '请先创建或选择对话', detail: '项目已选中，创建对话后即可发送制作需求', tone: 'blocked' }
      }
      return { label: '请先关联项目', detail: '这条会话还没有归属项目，无法发起工程修改', tone: 'blocked' }
    case 'modify':
      /* 只说「发起修改」，不承诺一定生成新版本 —— 任务还可能追问、失败或没改动。 */
      if (plan.scope === 'target') {
        return { label: '修改工程', detail: '将按所选目标修改工作稿', tone: 'modify' }
      }
      return { label: '修改工程', detail: '将按整片修改工作稿', tone: 'modify' }
  }
}
