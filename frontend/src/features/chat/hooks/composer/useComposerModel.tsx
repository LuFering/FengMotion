import type * as React from 'react'
import { HARNESSES, prefsKey, DEFAULT_PREFS, savePrefs, type ModelPrefs } from '@/features/harness/model/harnesses'
import { useHarnesses, availabilityOf, modelsOf, matchHarness, AVAILABILITY_LABEL } from '@/features/harness/hooks/useHarnesses'
import { useMemo } from 'react'
import { ContextMeter, type Kind } from '@/features/chat/components/bencho/ContextMeter'
import type { ContextUsageSnapshot } from '@/features/chat/components/LeiBoxComposer'
import { shouldShowMessageMeter } from '@/features/chat/model/conversationRound'
import type { ContextBreakdown } from '@/api/contracts'
import type { ChatMessage } from '@/features/chat/hooks/useChat'

export interface UseComposerModelArgs {
  breakdown: ContextBreakdown | null
  contextUsed: number | null
  contextWindow: number | null
  harnessId: string
  messages: ChatMessage[]
  model: string
  prefs: Record<string, ModelPrefs>
  setPrefs: React.Dispatch<React.SetStateAction<Record<string, ModelPrefs>>>
  thinking: string | null
  toolsTokens: number | null
  onCompact?: () => void
  compacting?: boolean
  canCompact?: boolean
  sessionUsage?: { hasSession: boolean; promptTokens?: number | null; cacheReadTokens?: number | null; contextWindow?: number | null } | null
}

/** 对话输入区的引擎与模型派生值：可选引擎和模型清单、实际生效的模型，以及上下文占用的快照、分档与是否显示。 */
export function useComposerModel({ breakdown, contextUsed, contextWindow, harnessId, messages, model, prefs, setPrefs, thinking, toolsTokens, onCompact, compacting = false, canCompact = false, sessionUsage = null }: UseComposerModelArgs) {
  /* ── 输入区派生值 ── */
  const harness = HARNESSES.find((h) => h.id === harnessId) ?? HARNESSES[0]
  const prefKey = prefsKey(harnessId, model)
  const currentPrefs: ModelPrefs = prefs[prefKey] ?? DEFAULT_PREFS
  void currentPrefs
  const setPref = (patch: Partial<ModelPrefs>) => {
    setPrefs((all) => {
      const next = { ...all, [prefKey]: { ...(all[prefKey] ?? DEFAULT_PREFS), ...patch } }
      savePrefs(next)
      return next
    })
  }
  void setPref
  /* 未接入的引擎不许发送（与首页同口径），附件/草稿至少有一个才算有内容。
     服务端会话同样可发：消息会真的保存（POST /chat-sessions/{id}/messages），
     只是回复要等 Agent 接入 —— 这一点由发送后的说明点明，不用禁用输入来表达。 */
  /**
   * 引擎可用性按**真实探测**判定（`/api/capabilities` 的 agent 项 + `/api/harnesses`），
   * 不用本地 harness.ready（那是演示数据）。
   *
   * 注意这里与服务端会话的差异：服务端会话发消息只要求「消息能保存」，
   * 后端 `POST /messages` 已实现（后端清单 §1.6 标 ✅），所以**不因引擎未接入而禁发**；
   * 本地草稿会话的回复要靠 Agent，未接入时发送没有意义，因此禁用。
   */
  const probe = useHarnesses()
  const stateOf = (id: string) => availabilityOf(probe, id)
  const harnessState = stateOf(harness.id)
  /**
   * 引擎不可用时模型胶囊要写出原因（未接入 / 配置有误 / 状态未知），不能只剩一句「选择模型」。
   * 检测中由胶囊骨架表达（harnessLoading），这里不重复；已接入为 null。
   * 状态词唯一来源是 harness 的 AVAILABILITY_LABEL（与设置页、首页同词）。
   */
  const engineStatus = harnessState.state === 'available' || harnessState.state === 'checking'
    ? null
    : { state: harnessState.state, label: AVAILABILITY_LABEL[harnessState.state], name: harness.name, note: harnessState.note }
  /**
   * 模型列表以**后端目录**为准（`/api/harnesses/{id}/models`）。
   * 本地 `harness.models` 是产品侧写的名字，与 DSH 实际路由的模型不一致。
   */
  const modelsOfHarness = (id: string) => modelsOf(probe, id)

  /**
   * 当前选中的模型可能不在后端目录里（本地默认值 `deepseek-chat` 在 DSH 路由中并不存在）。
   *
   * 用**派生值**而不是 effect 里 setState：effect 里改状态会触发级联渲染
   * （react 规则 set-state-in-effect），而且派生更符合 React 的数据流方向。
   */
  const selectedHarness = matchHarness(probe.harnesses, harnessId)

  const composerHarnesses = useMemo(() => probe.harnesses.map((h) => ({
    id: h.id,
    name: HARNESSES.find((item) => item.id === (h.id === 'dsh-sdk' ? 'deepseek' : h.id))?.name ?? h.name,
    iconUrl: HARNESSES.find((item) => item.id === (h.id === 'dsh-sdk' ? 'deepseek' : h.id))?.icon ?? './assets/brand/deepseek.svg',
    available: h.status === 'available',
    models: (probe.modelsByHarness[h.id] ?? []).map((m) => ({ id: m.id, name: m.label || m.id, reasoningEfforts: m.reasoningEfforts })),
  })), [probe.harnesses, probe.modelsByHarness])
  const backendModels = modelsOfHarness(selectedHarness?.id ?? harnessId).models
  const effectiveModel =
    backendModels.length === 0 || backendModels.some((m) => m.id === model)
      ? model
      : (backendModels.find((m) => m.default) ?? backendModels[0]).id
  /**
   * 五档强度始终可选，后端负责映射到模型真正支持的档位（不支持就逐级降级）。
   * 所以这里不做「模型是否支持该档」的拦截 —— 那会让用户以为选不了。
   */
  const effectiveEffort = thinking
  /**
   * 真正写进请求的模型（J1-6 实测）：只在后端目录里确有此模型时才带。
   * 目录还没装载时 effectiveModel 会退回本地默认值（deepseek-chat），
   * 创作任务带上它会被后端以「模型不在 DeepSeek Harness 目录中」拒掉；
   * 不带则由后端用目录默认模型（与回复流 `backendModels.length ? … : undefined` 同口径）。
   */
  const requestModel = backendModels.some((m) => m.id === effectiveModel) ? effectiveModel : undefined
  /**
   * 当前模型的上下文窗口（分母），来自后端模型目录。
   *
   * 这条兜底是必需的：DSH 只在 provider/model/窗口**变化时**才发一次
   * `request/context`，所以续接老会话时那一帧根本不会来（实测：全新会话有，
   * 续接会话没有）。只靠流里的帧，老会话的占用率永远不显示。
   * 模型目录里的 contextWindow 与流里那份是同一个值，可以直接用。
   */
  const modelContextWindow = backendModels.find((m) => m.id === effectiveModel)?.contextWindow

  /*
   * 组装官方输入框圆圈要的上下文快照。
   *
   * 字段名与形状照抄官方 hse 组件（contextUsage / context_window / blocks），
   * 不是我们自创的 —— 名字对不上官方会静默当作 null，圆圈恒显示 0%。
   *
   * 数据取「最后一条带 usage 的 AI 消息」：那是落库的持久事实，刷新后仍在；
   * 流式状态只在刚发完这一轮时存在，单独用会让圆圈一刷新就归零。
   */
  const lastUsageMsg = [...messages].reverse().find((m) => m.role === 'ai' && m.usage)?.usage
  /* 优先级：本轮/压缩刚拿到的实时水位 > 后端回查原生线程最新水位 > 消息落库水位 */
  const composerPromptTokens = contextUsed ?? sessionUsage?.promptTokens ?? lastUsageMsg?.promptTokens ?? null
  const composerWindow =
    contextWindow ?? sessionUsage?.contextWindow ?? lastUsageMsg?.contextWindow ?? modelContextWindow ?? 0
  const composerBreakdown = lastUsageMsg?.breakdown ?? breakdown ?? null
  const cacheReadTokens = sessionUsage?.cacheReadTokens ?? lastUsageMsg?.cacheReadTokens ?? 0
  const hasConversationContext = messages.some((m) => m.role === 'ai') || Boolean(sessionUsage?.hasSession)
  /*
   * 上下文构成分档：
   * - DSH 给了 5 档 breakdown 时原样展示 5 档；
   * - Codex / Claude 原生引擎只报实测 promptTokens（及可选 cacheReadTokens）时，按实测值拆成「缓存上下文 / 当前输入」；
   * - 即使模型未提供 contextWindow（例如自定义代理模型返回 null），也照常展示实测 token 数与压缩按钮，不隐藏圆环。
   */
  const messageMeterKinds: Kind[] = composerBreakdown
    ? [
        { id: 'sys', name: '系统', k: composerBreakdown.systemTokens / 1000 },
        { id: 'tools', name: '工具', k: ((toolsTokens ?? 0) + composerBreakdown.resultsTokens) / 1000 },
        { id: 'files', name: '文件', k: composerBreakdown.filesTokens / 1000 },
        { id: 'chat', name: '对话', k: composerBreakdown.chatTokens / 1000 },
        { id: 'mem', name: '记忆', k: composerBreakdown.memoryTokens / 1000 },
      ]
    : composerPromptTokens !== null && composerPromptTokens > 0
      ? (cacheReadTokens > 0 && cacheReadTokens < composerPromptTokens
          ? [
              { id: 'files', name: '缓存上下文', k: cacheReadTokens / 1000 },
              { id: 'chat', name: '当前输入', k: (composerPromptTokens - cacheReadTokens) / 1000 },
            ]
          : [{ id: 'chat', name: '当前上下文', k: composerPromptTokens / 1000 }])
      : []

  const composerContextUsage: ContextUsageSnapshot | null =
    composerWindow > 0 && composerPromptTokens !== null && composerPromptTokens > 0
      ? {
          context_window: composerWindow,
          blocks: composerBreakdown
            ? [
                { kind: 'system', source: 'prompt', name: '系统提示', tokens: composerBreakdown.systemTokens },
                { kind: 'memory', source: 'rules', name: '记忆与规则', tokens: composerBreakdown.memoryTokens },
                { kind: 'files', source: 'files', name: '附件与文件', tokens: composerBreakdown.filesTokens },
                { kind: 'results', source: 'tools', name: '工具输出', tokens: composerBreakdown.resultsTokens },
                { kind: 'chat', source: 'turns', name: '对话', tokens: composerBreakdown.chatTokens },
              ].filter((b) => b.tokens > 0)
            : [],
          projected_request_tokens: composerPromptTokens,
        }
      : null

  /* 圆环点开的内容：只要有实测 token 或会话已有历史 AI 回复，就提供进度条与真实压缩按钮。 */
  const hasRealTokens = messageMeterKinds.length > 0 && composerPromptTokens !== null && composerPromptTokens > 0
  const effectiveWindowK = composerWindow > 0
    ? Math.round(composerWindow / 1000)
    : hasRealTokens
      ? Math.max(1, Math.ceil(composerPromptTokens / 1000))
      : 100
  const composerMeterPanel =
    hasRealTokens || (hasConversationContext && Boolean(onCompact)) ? (
      <ContextMeter
        kinds={hasRealTokens ? messageMeterKinds : []}
        windowK={effectiveWindowK}
        windowKnown={composerWindow > 0}
        hasData={hasRealTokens}
        style="Bar"
        onCompact={onCompact}
        compacting={compacting}
        canCompact={canCompact}
      />
    ) : null

  /**
   * 消息区卡片要不要画：必须**两个数都有**。
   *
   * 分子优先读落库的 promptTokens（刷新后仍在）；刚发完、消息还没落库那一瞬
   * 落库值为空，退回流里的实时水位 contextUsed —— 否则卡片会「发完就消失一帧」。
   * 分母同理：优先落库，其次流，最后模型目录（续接老会话时 DSH 不发那一帧）。
   */
  const messagePromptTokens = lastUsageMsg?.promptTokens ?? contextUsed ?? null
  /* 卡片画在列表末尾、每条回复的收尾处，属于当前这条回复。
     末尾不是 AI 回复时不画 —— 详见 shouldShowMessageMeter 的说明。 */
  const showMessageMeter = shouldShowMessageMeter({
    messages,
    hasBreakdown: messageMeterKinds.length > 0,
    window: composerWindow,
    promptTokens: messagePromptTokens,
  })
  /** 引擎清单还在探测：输入框模型按钮据此显示骨架，而不是引擎自带的占位 ✦ */
  const harnessLoading = probe.listState === 'loading'
  /** 当前引擎还在探测（engineStatus 此时也为 null）：首页交接的自动发送要等它出结果 */
  const engineChecking = harnessState.state === 'checking'
  return { engineStatus, engineChecking, harnessLoading, backendModels, effectiveEffort, effectiveModel, requestModel, selectedHarness, showMessageMeter, messageMeterKinds, composerWindow, composerHarnesses, composerContextUsage, composerPromptTokens, composerMeterPanel }
}
