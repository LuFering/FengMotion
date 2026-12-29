/**
 * EmbeddedComposer —— 嵌入式对话输入框的 React 封装（第三方许可与说明见 THIRD_PARTY_NOTICES.md）。
 *
 * 不再有任何自研复刻：加号、权限菜单、附件区、上下文环、
 * 模型 + 推理档位胶囊、发送钮、以及它们的全部 GSAP 动效，
 * 都来自本地预编译脚本 `public/embedded-composer/composer-engine.js`
 * （2.7MB，自带 React / ReactDOM / GSAP / 图标，完全自包含）。
 *
 * 集成方式：脚本末尾暴露 `window.__EmbeddedComposer.mount(el, options)`，
 * 由本组件传入一个空 div 交给它挂载。官方内部用 Shadow DOM 隔离样式，
 * 因此不会与本站样式互相污染。
 *
 * 与原产物的唯一差异：去掉了「整页 600px 演示舞台」的外层布局
 * （见下方 fitStyle），让它以输入框的自然高度嵌进对话页。
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { resolveHarnessBrand } from '@/features/harness/model/harnesses'
import '@/features/chat/styles/components/embedded-composer.css'
import { type MountFn, writeComposerText } from '@/features/chat/components/embedded-composer/composerEngine'
import { useContextPopover } from '@/features/chat/components/embedded-composer/useContextPopover'
import { useComposerMount } from '@/features/chat/components/embedded-composer/useComposerMount'
import { applyComposerOverrides, composerShadowOf, setCustomAddButton, setCustomModelButton } from '@/features/chat/components/embedded-composer/composerOverrides'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { UiIcon, SemIcons, type IconSource } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'

declare global {
  interface Window {
    __EmbeddedComposer?: { mount: MountFn }
  }
}

/** 提交内容（官方 onSubmit 的 payload 子集）。 */
export interface EmbeddedSubmitPayload {
  text: string
  model?: string
  thinking?: string
  permission?: string
}

/** 官方上下文圆圈的构成块。 */
export interface ContextBlock {
  kind: string
  source: string
  name: string
  tokens: number
}

/**
 * 官方上下文圆圈要的数据快照。
 *
 * 字段名照抄官方 hse 组件的 props 约定（`contextUsage` + `blocks`），
 * 不是我们自创的形状 —— 名字传错官方会静默当作 null，圆圈恒显示 0%。
 */
export interface ContextUsageSnapshot {
  context_window: number
  /** 构成块；官方自己会排序、算「其他/未归类」并渲染列表 */
  blocks: ContextBlock[]
  projected_request_tokens?: number
  measured_prompt_tokens?: number
  estimated_prompt_tokens?: number
}

export interface EmbeddedComposerProps {
  onSubmit?: (payload: EmbeddedSubmitPayload) => void
  busy?: boolean
  /**
   * 停止当前生成。
   *
   * <p><strong>注意官方实现</strong>：它只看 `busy` 决定画停止键，
   * 并不检查 `onStop` 是否存在（bundle 里是 `A ? 停止键 : 发送键`，
   * 点击时 `A ? onStop?.() : submit()`）。所以「不传 onStop」并不能隐藏停止键，
   * 只会得到一个点了没反应的按钮。</p>
   *
   * <p>因此本组件把语义拆开：{@link canStop} 为真时才把 busy 传给官方组件，
   * 让停止键只在确实能停的时候出现。</p>
   */
  onStop?: () => void
  /**
   * 当前是否真的能停止。
   *
   * <p>与 busy 分开：工程任务（改工程/渲染/工作流）运行时要显示「忙碌、不可重复提交」，
   * 但不能给停止键 —— 那类任务走后端任务通道，会话流停不了它。
   * 为 false 时本组件不把 busy 透给官方组件，官方因此画发送键（禁用态）。</p>
   */
  canStop?: boolean
  /** 正在停止：官方据此把停止键切成「停止中」并禁用重复点击 */
  stopping?: boolean
  /**
   * 用户产生了真实输入（键盘/粘贴）。
   *
   * <p>用来作废「刚发送」标记：发送成功后官方输入框会迟来一次 flush，
   * 需要拦；但用户**主动重新输入同一句话**时不能拦，
   * 否则草稿存不下、那句话也没法作为新一轮发送。区分靠输入事件时序。</p>
   */
  onUserInput?: () => void
  /** 上下文快照；null 时官方圆圈显示 0% */
  contextUsage?: ContextUsageSnapshot | null
  /** 分子兜底：没有快照时用它算百分比 */
  contextUsageFallbackTokens?: number
  /**
   * 上下文弹层的内容。
   *
   * 官方圆环点开自带的是一张「预计下一次请求 N%」的小卡 —— 那是它自己的
   * 表述方式，和本项目要的「上下文被什么吃掉」不是一回事。这里把内容换成
   * 调用方给的节点（ContextMeter），由它画在内置弹层的位置上。
   */
  contextPanel?: React.ReactNode
  compacting?: boolean
  /**
   * 官方胶囊的模型清单。
   *
   * 官方胶囊读的是 `bridge.api.getSettings()` 返回的 `available_models`，
   * 而那个值就来自挂载时传入的 `models` —— 所以换掉这一项，
   * 胶囊里显示的就是后端真实目录，不需要自建控件。
   */
  models?: Array<{ id: string; label?: string }>
  /** 当前选中的模型 id；官方胶囊据此高亮并显示名字 */
  selectedModel?: string
  /** 已接入的引擎清单（官方胶囊第一级抽屉） */
  harnesses?: Array<{ id: string; name: string; iconUrl?: string; available?: boolean; models?: Array<{ id: string; name: string; reasoningEfforts?: string[] }> }>
  /**
   * 引擎清单还在探测。为真时给 composer 挂 `data-harness-loading`，
   * 模型按钮显示骨架，而不是引擎自带的占位 ✦；探测失败也会变回假，骨架不会一直转。
   */
  harnessLoading?: boolean
  /**
   * 当前引擎不可用时的状态词（取自 harness 的 AVAILABILITY_LABEL：未接入 / 配置有误 / 状态未知）。
   * 有值时模型胶囊显示「引擎名 · 状态词」，不再只剩官方的「选择模型」占位；null / 不传 = 照旧。
   * 可选字段，工作台等其他调用方不传则外观不变。
   */
  engineStatusLabel?: string | null
  /** 当前引擎 id */
  harness?: string
  /** 用户在抽屉里换了引擎 */
  onHarnessChange?: (id: string) => void
  /** 每个引擎的真实模型目录（换引擎后胶囊里要换成它的模型） */
  modelsByHarness?: Record<string, Array<{ id: string; label?: string }>>
  /** 用户在官方胶囊里换模型 */
  onModelChange?: (modelId: string) => void
  /** 用户在官方胶囊里换推理强度 */
  onThinkingChange?: (level: string) => void
  selectedEffort?: string | null
  modelTrigger?: 'pill' | 'square'
  showContextRing?: boolean
  /** 外部绑定的草稿内容（支持受控还原与清空） */
  draft?: string
  /** 文本变化回调（支持外部草稿库实时监听） */
  onDraftChange?: (text: string) => void
  /** 即时刷写回调（切页、失焦、发送前强刷，避免防抖遗漏） */
  onFlush?: (text: string) => void
  /**
   * 占位词。官方包写死「尽管问...」且无挂载参数，由包装层在 Shadow DOM 里替换（composerOverrides）。
   * 随发送模式变化：修改「描述要怎么改…」、只提问「问点什么…」（见 sendPlan.composerPlaceholderFor）。
   */
  placeholder?: string
  /**
   * 输入框内左下「+」的菜单项（R5 F4-1）。官方「+」只会点开本机文件选择（悬停文字「添加文件」），
   * 包装层不读它选的附件；传了本项时，官方「+」在原位隐藏（保留占位），由本组件在同一位置画一个
   * 带这些菜单项的「+」。不传 = 照旧显示官方「+」（对话页）。
   */
  addMenu?: ComposerAddMenuItem[]
  /** 自定义「+」的无障碍名称与悬停文字；不传时沿用工作台原样（名称「引用与清空」、悬停「引用资源 / 清空引用」）。 */
  addMenuLabel?: string
  /** 共享 React 引擎/模型选择器：传入时接管官方模型触发钮槽位，不修改预打包产物。 */
  modelPicker?: React.ReactNode
  /** 外部显式请求聚焦；异步输入框就绪后处理一次，普通重渲染不抢焦点。 */
  focusRequestKey?: number
}

/** 输入框「+」菜单的一项。 */
export type ComposerAddMenuItem = {
  id: string
  label: string
  hint?: string
  icon?: IconSource
  tone?: 'default' | 'danger'
  separatorBefore?: boolean
  disabled?: boolean
} & ({ onSelect: () => void; opensContext?: never } | { opensContext: true; onSelect?: never })

export function EmbeddedComposer({
  onSubmit,
  busy = false,
  contextUsage = null,
  contextUsageFallbackTokens = 0,
  contextPanel = null,
  compacting = false,
  models,
  selectedModel,
  harnesses,
  harnessLoading = false,
  engineStatusLabel = null,
  harness,
  onHarnessChange,
  modelsByHarness,
  onModelChange,
  onThinkingChange,
  selectedEffort,
  modelTrigger = 'pill',
  showContextRing = true,
  draft,
  onDraftChange,
  onFlush,
  onStop,
  canStop = false,
  stopping = false,
  onUserInput,
  placeholder,
  addMenu,
  addMenuLabel,
  modelPicker,
  focusRequestKey = 0,
}: EmbeddedComposerProps) {
  const customAdd = Boolean(addMenu && addMenu.length > 0)
  const customModel = Boolean(modelPicker)
  const hostRef = useRef<HTMLDivElement>(null)
  const instanceRef = useRef<ReturnType<MountFn> | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const handledFocusRequest = useRef(0)
  const latestTextRef = useRef<string>(draft ?? '')
  const draftRef = useRef(draft)
  const draftChangeRef = useRef(onDraftChange)
  const flushRef = useRef(onFlush)
  /* 停止回调：挂载 effect 只跑一次，闭包会捕获旧的 onStop，
     所以和 flush/submit 一样用 ref 转发最新值。 */
  const stopRef = useRef(onStop)
  const userInputRef = useRef(onUserInput)
  const canStopRef = useRef(canStop)
  const placeholderRef = useRef(placeholder)
  const [localEffort, setLocalEffort] = useState('medium')
  /* 绑定完成时用一次 setState 触发重渲染，好让下面「每次渲染都校验」的
     草稿回填 effect 立刻有机会跑一次（官方组件异步挂载，光靠 draft 变化不够）。 */
  const [textareaReady, setTextareaReady] = useState(false)
  /* 递增即触发官方组件重新挂载：用于「发送键 ⇄ 停止键」切换
     （官方没有暴露重新绑定回调的接口）。 */
  const [remountTick, setRemountTick] = useState(0)
  const retryFocus = useRef(false)
  const retryMount = () => {
    retryFocus.current = true
    setRemountTick(value => value + 1)
  }
  const effectiveEffort = selectedEffort ?? localEffort
  /* 回调放 ref：挂载只发生一次，不能因 props 变化重建组件 */
  const submitRef = useRef(onSubmit)
  const modelsRef = useRef(models)
  const selectedRef = useRef(selectedModel)
  const hzRef = useRef({ harnesses, harness, onHarnessChange, modelsByHarness, effectiveEffort, modelTrigger, showContextRing, harnessLoading })
  const modelCbRef = useRef(onModelChange)
  const thinkCbRef = useRef(onThinkingChange)
  /* 「最新值」ref 在每次提交后同步，而不是在渲染期写（渲染期读写 ref 不纯，
     并发渲染被丢弃时会留下没提交的值）。布局 effect 先于本组件所有普通 effect
     与官方组件的事件回调执行，读到的仍是本次渲染的最新 props。故意不写依赖数组。 */
  useLayoutEffect(() => {
    draftRef.current = draft
    draftChangeRef.current = onDraftChange
    flushRef.current = onFlush
    stopRef.current = onStop
    userInputRef.current = onUserInput
    canStopRef.current = canStop
    placeholderRef.current = placeholder
    submitRef.current = onSubmit
    modelsRef.current = models
    selectedRef.current = selectedModel
    hzRef.current = { harnesses, harness, onHarnessChange, modelsByHarness, effectiveEffort, modelTrigger, showContextRing, harnessLoading }
    modelCbRef.current = onModelChange
    thinkCbRef.current = onThinkingChange
  })

  const loadError = useComposerMount({ canStopRef, draftChangeRef, draftRef, flushRef, hostRef, hzRef, instanceRef, latestTextRef, modelCbRef, modelsRef, placeholderRef, remountTick, selectedRef, setLocalEffort, setTextareaReady, stopRef, submitRef, textareaRef, thinkCbRef, userInputRef })

  /**
   * 把外部草稿写回官方组件的 textarea。
   *
   * <p><strong>为什么故意不写依赖数组</strong>：官方组件是异步挂载的，
   * textarea 在 shadow DOM 里出现的时间不确定。若只在 [draft] 变化时执行，
   * 「刷新后草稿从 localStorage 恢复」这一场景就会漏掉 —— 那时 draft 早在
   * 绑定完成前就有值了，effect 执行时 textareaRef 还是 null，之后不再重跑，
   * 结果就是「草稿在存储里、输入框却空着」（真机实测复现）。
   * 每次渲染都校验一次代价极小（一次字符串比较），且能保证在 textarea
   * 就绪的那一刻补上；正常输入时两者相等，不会覆盖用户正在打的字。</p>
   */
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea || draft === undefined) return
    if (textarea.value === draft) return
    latestTextRef.current = draft
    writeComposerText(textarea, draft)
    /* 草稿被外部清空（发送成功）时，官方输入框里可能还留着原文。
       不同步清掉的话，它的 blur / unmount 回调会把旧文字 flush 回草稿，
       用户下次进来就看到「已经发出去的话还在输入框里」。 */
    if (draft === '' && textarea.value !== '') {
      writeComposerText(textarea, '')
    }
  })

  useEffect(() => {
    instanceRef.current?.update?.({ busy: canStop ? busy : false, stopping })
  }, [busy, stopping, canStop, textareaReady])

  /* 「+」与共享模型选择器定位：原位隐藏官方按钮，由 React 控件按实时坐标贴合。 */
  const [addAnchor, setAddAnchor] = useState<{ left: number; top: number } | null>(null)
  const [modelAnchor, setModelAnchor] = useState<{ left: number; top: number; right: number; width: number; height: number } | null>(null)
  useEffect(() => {
    const host = hostRef.current
    const shadow = composerShadowOf(host)
    if (!host || !shadow) return
    let frame = 0
    const place = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const nextAdd = setCustomAddButton(shadow, host, customAdd)
        setAddAnchor((prev) => (prev?.left === nextAdd?.left && prev?.top === nextAdd?.top ? prev : nextAdd))
        const nextModel = setCustomModelButton(shadow, host, customModel)
        setModelAnchor((prev) => (
          prev?.left === nextModel?.left
          && prev?.top === nextModel?.top
          && prev?.right === nextModel?.right
          && prev?.width === nextModel?.width
          && prev?.height === nextModel?.height
            ? prev
            : nextModel
        ))
      })
    }
    place()
    if (!customAdd && !customModel) return () => cancelAnimationFrame(frame)
    const ro = new ResizeObserver(place)
    ro.observe(host)
    const mo = new MutationObserver(place)
    mo.observe(shadow, { childList: true, subtree: true })
    window.addEventListener('resize', place)
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
      mo.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [customAdd, customModel, textareaReady, remountTick, harnesses, harness, selectedModel, modelTrigger])

  /* 模式切换时立刻换占位词（挂载期的观察者只在 DOM 变化时补写） */
  useEffect(() => {
    const shadow = composerShadowOf(hostRef.current)
    if (shadow) applyComposerOverrides(shadow, placeholder)
  }, [placeholder, textareaReady])

  /**
   * 工程任务运行中（busy 为真但停不了）时，锁住整个输入框。
   *
   * <p>为什么用官方的 `disabled` 而不是自己改按钮：官方把它映射成宿主元素的
   * `inert`，是整体不可交互的语义 —— 既阻止重复提交，也不会画出一个
   * 看着能停、实际停不了的停止键。工程任务跑完会自动解锁。</p>
   */
  useEffect(() => {
    const locked = Boolean(busy) && !canStop
    instanceRef.current?.update?.({ disabled: locked })
    const host = hostRef.current
    if (host) {
      if (locked) {
        // 压缩面板位于宿主内，宿主提示会盖住面板中的计时与操作。
        if (compacting) host.removeAttribute('title')
        else host.title = '工程任务进行中，完成后可以继续输入'
        host.setAttribute('data-locked-by-task', '')
      } else {
        host.removeAttribute('title')
        host.removeAttribute('data-locked-by-task')
      }
    }
  }, [busy, canStop, compacting, remountTick, textareaReady])

  /**
   * onStop 从无到有（或反之）时，必须重新挂载官方组件才能切换「发送/停止」键：
   * mount 时没传 onStop 的话，update() 也无法补上这个回调。
   * 只在布尔状态翻转时重挂，避免每次渲染都重建输入框。
   */
  const prevCanStopRef = useRef(canStop)
  useEffect(() => {
    if (prevCanStopRef.current === canStop) return
    prevCanStopRef.current = canStop
    /* 官方实例没有暴露「重新绑定回调」的入口，只能重建。
       重建前把当前文本留住，重建后由草稿回填 effect 写回去。
       受控时以外部草稿为准：发送后草稿已清空，但 textarea 里的原话可能还没被回填 effect 清掉，
       此时（回复流刚登记、canStop 翻转）若读 textarea，会把已发出的原话带进新实例并写回草稿。 */
    const text = draftRef.current !== undefined ? draftRef.current : (textareaRef.current?.value ?? '')
    instanceRef.current?.destroy?.()
    instanceRef.current = null
    textareaRef.current = null
    setTextareaReady(false)
    latestTextRef.current = text
    draftRef.current = text
    /* 触发挂载 effect 重跑：用一个递增 key 无法在这里做到，
       改为直接调用内部的挂载函数 —— 见下方 remount 状态。 */
    setRemountTick((n) => n + 1)
  }, [canStop])

  /* 模型目录是异步到的（/api/harnesses/{id}/models），到了就推给官方胶囊。
     官方 update 会合并 props 并重渲染，胶囊里的清单随之更新。 */
  useEffect(() => {
    if (!models || models.length === 0) return
    instanceRef.current?.update?.({
      models: models.map((m) => m.id),
      selectedModel: selectedRef.current ?? models[0]?.id,
    })
  }, [models])

  /* 用户换了模型（或后端默认模型变化）时同步给官方胶囊 */
  useEffect(() => {
    if (!selectedModel) return
    instanceRef.current?.update?.({ selectedModel })
  }, [selectedModel])

  /* 引擎清单与目录异步到；到了推给官方胶囊，抽屉里才有内容可列 */
  useEffect(() => {
    instanceRef.current?.update?.({
      harnesses: harnesses ?? [],
      harness: harness ?? '',
      selectedHarnessId: harness ?? null,
      selectedEffort: effectiveEffort,
      modelTrigger,
      showContextRing,
      modelsByHarness: modelsByHarness ?? {},
    })
  }, [harnesses, harness, modelsByHarness, effectiveEffort, modelTrigger, showContextRing])

  /* 引擎清单探测中：给 composer 挂 data-harness-loading，模型按钮显示骨架。
     composer 在官方组件的 shadow DOM 里、异步挂载，所以等 textarea 就绪
     （此时 flatten 已完成）或重挂载后再同步；探测结束（含失败）即移除。 */
  useEffect(() => {
    const surface = hostRef.current?.querySelector('[data-motion-surface]') as HTMLElement | null
    const composer = surface?.shadowRoot?.querySelector('.original-composer-container') as HTMLElement | null
    if (!composer) return
    composer.toggleAttribute('data-harness-loading', Boolean(harnessLoading))
    composer.toggleAttribute('data-show-context', Boolean(showContextRing))
  }, [harnessLoading, showContextRing, textareaReady, remountTick])

  /* 引擎不可用：模型胶囊的文字由官方词条「选择模型」写死（composer.selectModel，挂载参数改不了），
     所以在 composer 上挂 data-engine-status 与一个字符串变量，由 composerStyles 把胶囊文字换成状态词。
     时机与上面的骨架标记相同：等 textarea 就绪或重挂载后再同步。 */
  useEffect(() => {
    const surface = hostRef.current?.querySelector('[data-motion-surface]') as HTMLElement | null
    const composer = surface?.shadowRoot?.querySelector('.original-composer-container') as HTMLElement | null
    if (!composer) return
    if (engineStatusLabel) {
      composer.setAttribute('data-engine-status', '')
      composer.style.setProperty('--lbx-engine-status', JSON.stringify(engineStatusLabel))
    } else {
      composer.removeAttribute('data-engine-status')
      composer.style.removeProperty('--lbx-engine-status')
    }
  }, [engineStatusLabel, textareaReady, remountTick])

  /* 上下文数据后到（一轮跑完或回查线程日志才有），所以单独一个 effect 推给官方组件。
     只要有 contextPanel（哪怕模型未上报 contextWindow 或老会话尚无读数），就给官方组件一个占位快照以锚定 32×32 槽位。 */
  useEffect(() => {
    const tokens = contextUsageFallbackTokens ?? 0
    const anchorUsage: ContextUsageSnapshot | null = contextUsage
      ?? (contextPanel
        ? { context_window: Math.max(tokens, 1000), blocks: [], projected_request_tokens: tokens }
        : null)
    instanceRef.current?.update?.({
      contextUsage: anchorUsage,
      contextUsageFallbackTokens: tokens,
    })
  }, [contextUsage, contextUsageFallbackTokens, contextPanel, textareaReady])

  useEffect(() => {
    if (!textareaReady || busy) return
    const request = focusRequestKey > 0 && handledFocusRequest.current !== focusRequestKey
    if (!request && !retryFocus.current) return
    const initialFocus = document.activeElement
    const expires = performance.now() + 800
    let frame = 0
    const focus = () => {
      const field = textareaRef.current
      if (!field) return
      // 官方组件刚同步完草稿时会暂时隐藏正文一帧。只在可见后聚焦，用户已移走焦点时放弃。
      if (getComputedStyle(field).visibility !== 'visible' && performance.now() < expires) {
        frame = requestAnimationFrame(focus)
        return
      }
      retryFocus.current = false
      if (request) handledFocusRequest.current = focusRequestKey
      if (document.activeElement === document.body || (request && initialFocus === document.activeElement)) {
        field.focus({ preventScroll: true })
      }
    }
    frame = requestAnimationFrame(focus)
    return () => cancelAnimationFrame(frame)
  }, [textareaReady, busy, focusRequestKey])

  const openAfterMenu = useRef(false)
  const { ctxOpen, ringRef, popRef, panelId, pinCtx, openCtx, closeCtx, toggleCtx, dismissCtx, cancelTimer } =
    useContextPopover(Boolean(contextPanel && textareaReady && !loadError))

  /* 圆环的进度比例与展示文案：
     1) 有窗口上限 + 实测 token → 精确百分比（如 42）与真实弧长；
     2) 无窗口上限 + 实测 token（如自定义代理模型）→ 紧凑 token 简写（如 325K），不伪造百分比；
     3) 老会话尚无读数 → 显示「—」，点开仍可直接压缩。 */
  const tokens = contextUsageFallbackTokens ?? 0
  const ratio =
    contextUsage && contextUsage.context_window > 0 && tokens > 0
      ? Math.min(1, tokens / contextUsage.context_window)
      : null
  const ringText = ratio !== null
    ? String(Math.round(ratio * 100))
    : tokens > 0
      ? (tokens >= 1_000_000 ? `${(tokens / 1_000_000).toFixed(1)}M` : tokens >= 1000 ? `${Math.round(tokens / 1000)}K` : String(tokens))
      : '—'
  const canOpenCompact = addMenu?.some(item => item.opensContext)
  const closeContextPanel = () => {
    dismissCtx()
    ringRef.current?.focus({ preventScroll: true })
  }
  const ringArcRatio = ratio ?? 0
  const ringAriaLabel = ratio !== null
    ? `上下文占用 ${Math.round(ratio * 100)}%`
    : tokens > 0
      ? `已用上下文 ${ringText}`
      : '查看上下文与压缩'

  return (
    /* 圆钮必须放在 .lbx-host **内部** —— 那个容器是 position:relative，
       放外面的话 offsetParent 会一路找到 .cv3-seat，right 的参照系就错了
       （实测偏了 182px，正好压在模型胶囊上）。 */
    <div ref={hostRef} className="lbx-host" data-mounting={!textareaReady && !loadError || undefined}
      style={{ '--lbx-engine-color': resolveHarnessBrand(harness).color } as CSSProperties}>
      {loadError && <div className="lbx-load-error" role="alert">
        <UiIcon icon={SemIcons.warning} size="sm" />
        <span>{loadError}</span>
        <Button type="button" variant="outline" size="sm" onClick={retryMount} aria-label="重新加载输入框">重新加载</Button>
      </div>}
      {/* 自己画的上下文圆钮：盖在官方圆钮被隐藏的那个位置上。 */}
      {contextPanel ? (
        <div className="lbx-ctxwrap" onMouseEnter={openCtx} onMouseLeave={closeCtx}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) dismissCtx()
          }}
          onKeyDown={event => {
            if (event.key !== 'Escape' || !ctxOpen || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            closeContextPanel()
          }}>
          <button
            ref={ringRef}
            type="button"
            className="lbx-ctxring"
            aria-description={canOpenCompact ? '查看用量与压缩选项' : '查看用量明细'}
            aria-label={compacting ? '正在压缩上下文' : ringAriaLabel}
            aria-busy={compacting}
            aria-haspopup="dialog"
            aria-expanded={ctxOpen}
            aria-controls={ctxOpen ? panelId : undefined}
            onClick={toggleCtx}
          >
            <svg className="lbx-ctx-gauge" viewBox="0 0 32 32" aria-hidden="true">
              <circle cx="16" cy="16" r="13" fill="none" strokeWidth="3" className="lbx-ctxring-trail" />
              {ringArcRatio > 0 || compacting ? (
                <circle
                  cx="16"
                  cy="16"
                  r="13"
                  fill="none"
                  strokeWidth="3"
                  strokeLinecap="round"
                  className="lbx-ctxring-path"
                  strokeDasharray={`${2 * Math.PI * 13}`}
                  strokeDashoffset={`${2 * Math.PI * 13 * (compacting ? 0.72 : 1 - ringArcRatio)}`}
                  transform="rotate(-90 16 16)"
                />
              ) : null}
            </svg>
            <span className="lbx-ctx-value" aria-hidden="true">
              {canOpenCompact && <UiIcon icon={SemIcons.compactContext} size="sm" strokeWidth={2} />}
              {!compacting && (!canOpenCompact || (ratio !== null && ringText.length <= 2)) && <span>{ringText}</span>}
            </span>
          </button>
          {ctxOpen && (
            <div
              ref={popRef}
              className="lbx-ctxpop"
              role="dialog"
              tabIndex={-1}
              aria-label="上下文组成"
              id={panelId}
              onPointerDown={pinCtx}
              onFocus={pinCtx}
              onMouseEnter={cancelTimer}
            >
              {contextPanel}
              <HintTooltip label="收起用量面板" kbd="Esc" side="top">
                <Button type="button" variant="ghost" size="icon-xs" className="lbx-ctx-close"
                  aria-label="收起用量面板" onClick={closeContextPanel}>
                  <UiIcon icon={SemIcons.close} size="sm" />
                </Button>
              </HintTooltip>
            </div>
          )}
        </div>
      ) : null}
      {/* 自己的「+」：盖在官方「+」原位（官方那枚已隐藏但保留占位） */}
      {!loadError && customAdd && addAnchor ? (
        <div className="lbx-addwrap" style={{ left: addAnchor.left, top: addAnchor.top }}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="lbx-addbtn" aria-label={addMenuLabel ?? '引用与清空'} title={addMenuLabel ?? '引用资源 / 清空引用'}>
                <UiIcon icon={SemIcons.plus} size="sm" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" sideOffset={8} className="lbx-addmenu"
              onCloseAutoFocus={event => {
                if (!openAfterMenu.current) return
                openAfterMenu.current = false
                if (!ringRef.current) return
                event.preventDefault()
                pinCtx()
                ringRef.current.focus({ preventScroll: true })
              }}>
              {addMenu!.map((item, idx) => (
                <div key={item.id} className="lbx-addgroup">
                  {item.separatorBefore && idx > 0 && <DropdownMenuSeparator className="lbx-addsep" />}
                  <DropdownMenuItem
                    disabled={item.disabled}
                    onSelect={() => {
                      if (item.opensContext) openAfterMenu.current = true
                      else item.onSelect()
                    }}
                    className="lbx-additem"
                    data-tone={item.tone === 'danger' ? 'danger' : undefined}
                  >
                    {item.icon ? (
                      <span className="lbx-additem-ico" aria-hidden="true">
                        <UiIcon icon={item.icon} size="sm" />
                      </span>
                    ) : null}
                    <span className="lbx-additem-copy">
                      <span className="lbx-additem-label">{item.label}</span>
                      {item.hint ? <span className="lbx-additem-hint">{item.hint}</span> : null}
                    </span>
                  </DropdownMenuItem>
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      {/* 共享 React 引擎/模型选择器：盖在官方模型按钮槽位上（不改预打包产物） */}
      {!loadError && customModel && modelAnchor ? (
        <div
          className={`lbx-modelwrap lbx-modelwrap--${modelTrigger}`}
          style={modelTrigger === 'square'
            ? { left: modelAnchor.left, top: modelAnchor.top, width: modelAnchor.width, height: modelAnchor.height }
            : { right: modelAnchor.right, top: modelAnchor.top, height: modelAnchor.height }}
        >
          {modelPicker}
        </div>
      ) : null}
    </div>
  )
}

export default EmbeddedComposer
