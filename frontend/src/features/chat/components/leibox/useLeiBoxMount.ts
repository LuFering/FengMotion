import { errorMessage } from '@/shared/lib/errorMessage'
import type * as React from 'react'
import { useLayoutEffect, useEffectEvent, useState } from 'react'
import { loadEngine, writeComposerText, isProgrammaticWrite } from '@/features/chat/components/leibox/leiboxEngine'
import { composerThemeCss, PILL_CSS } from '@/features/chat/components/leibox/leiboxStyles'
import { createImeTracker, matchesSendKey } from '@/features/chat/model/imeEnter'
import { loadSettings } from '@/features/settings/model/settings-model'
import { applyComposerOverrides } from '@/features/chat/components/leibox/leiboxOverrides'
import type { LeiBoxSubmitPayload } from '@/features/chat/components/LeiBoxComposer'

export interface UseLeiBoxMountArgs {
  canStopRef: React.RefObject<boolean>
  draftChangeRef: React.RefObject<((text: string) => void) | undefined>
  draftRef: React.RefObject<string | undefined>
  flushRef: React.RefObject<((text: string) => void) | undefined>
  hostRef: React.RefObject<HTMLDivElement | null>
  hzRef: React.RefObject<{ harnesses: { id: string; name: string; iconUrl?: string; available?: boolean; models?: Array<{ id: string; name: string; reasoningEfforts?: string[] }> }[] | undefined; harness: string | undefined; onHarnessChange: ((id: string) => void) | undefined; modelsByHarness: Record<string, { id: string; label?: string }[]> | undefined; effectiveEffort: string; modelTrigger: 'pill' | 'square'; showContextRing: boolean; harnessLoading: boolean }>
  instanceRef: React.RefObject<{ destroy?: () => void; update?: (options: Record<string, unknown>) => void } | null>
  latestTextRef: React.RefObject<string>
  modelCbRef: React.RefObject<((modelId: string) => void) | undefined>
  modelsRef: React.RefObject<{ id: string; label?: string }[] | undefined>
  /** 占位词（随模式变化）；见 leiboxOverrides */
  placeholderRef: React.RefObject<string | undefined>
  remountTick: number
  selectedRef: React.RefObject<string | undefined>
  setLocalEffort: React.Dispatch<React.SetStateAction<string>>
  setTextareaReady: React.Dispatch<React.SetStateAction<boolean>>
  stopRef: React.RefObject<(() => void) | undefined>
  submitRef: React.RefObject<((payload: LeiBoxSubmitPayload) => void) | undefined>
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  thinkCbRef: React.RefObject<((level: string) => void) | undefined>
  userInputRef: React.RefObject<(() => void) | undefined>
}

/**
 * 挂载 LeiBox 官方输入框并适配到本页：传入引擎、模型与回调，压平演示舞台、同步主题与样式，
 * 定位上下文圆环，桥接内部输入框与草稿；remountTick 变化时整体重建。
 */
export function useLeiBoxMount({ canStopRef, draftChangeRef, draftRef, flushRef, hostRef, hzRef, instanceRef, latestTextRef, modelCbRef, modelsRef, placeholderRef, remountTick, selectedRef, setLocalEffort, setTextareaReady, stopRef, submitRef, textareaRef, thinkCbRef, userInputRef }: UseLeiBoxMountArgs) {
  const [failure, setFailure] = useState<{ tick: number; message: string } | null>(null)
  // 清理时回调取最新版本，文本取本次挂载的 textarea，避免重挂载丢草稿。
  const flushText = useEffectEvent((value: string) => flushRef.current?.(value))
  // Suspense 隐藏面板时会暂时解绑 host ref。与布局同步清理和重挂，避免引擎恰在此时加载完后留下空输入框。
  useLayoutEffect(() => {
    let disposed = false
    let failed = false
    let switchTimer: number | undefined
    let frame = 0
    let backup = 0
    let deadline = 0
    const clearAttempts = () => {
      window.cancelAnimationFrame(frame)
      window.clearInterval(backup)
      window.clearTimeout(deadline)
    }
    let themeObserver: MutationObserver | null = null
    let anchorObserver: ResizeObserver | null = null
    let anchorMutation: MutationObserver | null = null
    /** 隐藏权限下拉、替换占位词（官方包无对应参数）；见 leiboxOverrides */
    let overrideObserver: MutationObserver | null = null
    let anchorFrame = 0
    /** 解绑 textarea 上的输入法守卫；flatten 成功后才有值 */
    let detachIme: (() => void) | null = null
    /** 本次挂载绑定到的 textarea：清理时用它而不是 textareaRef.current ——
        重建路径（LeiBoxComposer 的 canStop 翻转）会先把 ref 置空再触发清理，读 ref 会漏掉最后一次草稿 flush。
        挂载是异步的，只能在绑定那一刻记下，不能在 effect 开头取。 */
    let boundTextarea: HTMLTextAreaElement | null = null
    const host = hostRef.current
    if (!host) return
    const fail = (message: string) => {
      if (disposed || failed || hostRef.current !== host) return
      failed = true
      clearAttempts()
      host.style.visibility = ''
      instanceRef.current?.destroy?.()
      instanceRef.current = null
      setFailure({ tick: remountTick, message })
    }

    const positionContextRing = () => {
      cancelAnimationFrame(anchorFrame)
      anchorFrame = requestAnimationFrame(() => {
        if (disposed) return
        const shadow = host.querySelector('[data-motion-surface]')?.shadowRoot
        const anchor = shadow?.querySelector('button[aria-label^="Context"]')
        if (!anchor) { host.removeAttribute('data-context-anchored'); return }
        const base = host.getBoundingClientRect()
        const rect = anchor.getBoundingClientRect()
        if (!rect.width || !rect.height) { host.removeAttribute('data-context-anchored'); return }
        host.style.setProperty('--lbx-context-left', `${rect.left - base.left}px`)
        host.style.setProperty('--lbx-context-top', `${rect.top - base.top}px`)
        host.setAttribute('data-context-anchored', '')
      })
    }

    void loadEngine().then(() => {
      if (disposed || hostRef.current !== host) return
      const factory = window.__LeiBoxComposer
      if (!factory) { fail('输入框组件未就绪。'); return }
      instanceRef.current = factory.mount(host, {
        /* 官方胶囊的模型清单直接读这里（bridge.api.getSettings 的 available_models），
           所以传真实目录它显示的就是真模型，不用另做一套控件。 */
        models: (modelsRef.current ?? []).map((m) => m.id),
        selectedModel: selectedRef.current ?? modelsRef.current?.[0]?.id,
        harnesses: hzRef.current.harnesses ?? [],
        harness: hzRef.current.harness ?? '',
        selectedHarnessId: hzRef.current.harness ?? null,
        selectedEffort: hzRef.current.effectiveEffort,
        modelTrigger: hzRef.current.modelTrigger,
        showContextRing: hzRef.current.showContextRing,
        modelsByHarness: hzRef.current.modelsByHarness ?? {},
        onHarnessChange: (id: string) => hzRef.current.onHarnessChange?.(id),
        onModelChange: (id: string) => modelCbRef.current?.(id),
        onSelectionChange: (selection: { harnessId: string; modelId: string }) => {
          hzRef.current.onHarnessChange?.(selection.harnessId)
          modelCbRef.current?.(selection.modelId)
        },
        onEffortChange: (level: string) => { setLocalEffort(level); thinkCbRef.current?.(level) },
        onValueChange: (level: string) => thinkCbRef.current?.(level),
        onSubmit: (payload: LeiBoxSubmitPayload) => {
          if (payload?.text?.trim()) {
            flushRef.current?.(payload.text.trim())
            submitRef.current?.(payload)
          }
        },
        /* 能停时：busy=true + onStop → 官方画可点的停止键。
           不能停（工程任务在跑）：先传 busy=false 画发送键，
           再由下面的 effect 把它禁用并改说明文案 —— 直接传 busy=true 会画停止键，
           即使禁用也会让人以为「这个能停」。 */
        ...(canStopRef.current
          ? { busy: true, onStop: () => stopRef.current?.(), stopping: false }
          : { busy: false }),
      })

      /* 官方根节点带 min-height:600px（它独立成页时的画布高度）。
         这层样式在 Shadow DOM 内部，外部 CSS 穿不进去，只能挂载后改 style。
         注意：**不要给宿主写死高度** —— 官方根节点的实际高度（约 180px）
         比内部输入框（约 132px）多一圈内边距，写死会把内容裁掉、
         露出一条白边。这里只做「取消最小高度」这一件事，高度交给内容自己决定。 */
      /* 官方产物的 DOM 是「演示页」形状：
           DIV
             MAIN.original-deep-agent-stage   ← 600px 白底画布（整页舞台）
               DIV.original-composer-container ← 真正的输入框，132px
         保留 React 渲染的全部节点，只压平舞台样式，避免卸载时节点错位。 */
      const flatten = () => {
        const host = hostRef.current
        const surface = host?.querySelector('[data-motion-surface]') as HTMLElement | null
        const shadow = surface?.shadowRoot
        if (!surface || !shadow) return false
        const stage = shadow.querySelector('.original-deep-agent-stage') as HTMLElement | null
        const composer = shadow.querySelector('.original-composer-container') as HTMLElement | null
        const textarea = shadow.querySelector<HTMLTextAreaElement>('textarea.composer-textarea')
        if (!stage || !composer || !textarea) return false

        /* 1) 继承舞台上的主题变量（--theme-*）与语义属性，否则输入框会丢配色 */
        const stageStyle = stage.getAttribute('style') ?? ''
        composer.setAttribute(
          'style',
          `${composer.getAttribute('style') ?? ''};${stageStyle}`
            .replace(/min-height[^;]*;?/g, '')
            .replace(/height[^;]*;?/g, ''),
        )
        for (const name of ['data-original-ready', 'data-reduced-motion', 'data-motion-surface']) {
          const value = stage.getAttribute(name)
          if (value !== null) composer.setAttribute(name, value)
        }
        /* 保留类名里与排版相关的部分（font-sans / text-text-base），
           去掉深色舞台专用的布局类 */
        composer.classList.add('font-sans', 'text-text-base')
        composer.toggleAttribute('data-workbench', Boolean(host?.closest('.wb-compose-box')))
        /* 引擎清单探测中：flatten 一拿到 composer 就挂骨架标记，赶在 restore() 让宿主可见之前，
           否则按钮会先露出约 200ms 的占位 ✦（2026-11-24 慢路径实测）。之后的变化由 LeiBoxComposer 的 effect 同步。 */
        composer.toggleAttribute('data-harness-loading', Boolean(hzRef.current.harnessLoading))
        composer.toggleAttribute('data-show-context', hzRef.current.showContextRing)

        const resolveEffectiveTheme = (): 'dark' | 'light' | 'tactile' => {
          const docTheme = document.documentElement.getAttribute('data-theme')
          if (docTheme === 'dark' || docTheme === 'tactile' || docTheme === 'light') return docTheme
          const hostEl = hostRef.current
          const closestTheme = hostEl?.closest('[data-theme]')?.getAttribute('data-theme')
          if (closestTheme === 'dark' || closestTheme === 'tactile' || closestTheme === 'light') return closestTheme
          const closestMode = hostEl?.closest('[data-mode]')?.getAttribute('data-mode')
          if (closestMode === 'dark') return 'dark'
          return 'dark' // 工作台默认纯黑模式兜底
        }

        const syncTheme = () => {
          const theme = resolveEffectiveTheme()
          /* 全局 html.theme-switching 进不了 Shadow DOM：不在这里同步禁用过渡，
             输入框会单独从上一主题的底色慢慢渐变（浅→深时先闪一下白），与外面不同帧 */
          if (composer.dataset.theme && composer.dataset.theme !== theme) {
            composer.dataset.themeSwitching = '1'
            window.clearTimeout(switchTimer)
            switchTimer = window.setTimeout(() => { delete composer.dataset.themeSwitching }, 320)
          }
          composer.dataset.theme = theme
          surface.dataset.theme = theme
          surface.toggleAttribute('data-fm-reduce-motion', document.documentElement.dataset.motion === 'reduce')
          composer.classList.toggle('dark', theme === 'dark')
          const vars = theme === 'dark'
            ? { bg: '#121316', elevated: '#16171b', fg: '#ededed', secondary: '#9a9a9a', border: 'rgba(255,255,255,0.08)', hover: 'rgba(255,255,255,0.06)' }
            : theme === 'tactile'
              ? { bg: '#f3efe4', elevated: '#faf8f1', fg: '#22231f', secondary: '#55534a', border: 'rgba(34,35,31,0.18)', hover: '#e7e1d2' }
              : { bg: '#ffffff', elevated: '#ffffff', fg: '#1f2937', secondary: '#667085', border: '#e5e7eb', hover: '#f1f3f6' }
          for (const [name, value] of Object.entries({
            '--theme-bg': vars.bg,
            '--theme-elevated': vars.elevated,
            '--theme-fg': vars.fg,
            '--theme-text-secondary': vars.secondary,
            '--theme-border': vars.border,
            '--theme-hover': vars.hover,
          })) {
            composer.style.setProperty(name, value)
          }
        }
        /* 初次挂载即冻结一切过渡：第三方官方表面默认带 bg-elevated-bg（白底）+ transition-all，
           若未在注入主题样式前关闭过渡，抽屉展开或重挂载时会在深色/纸感下肉眼可见地从白底闪暗。 */
        composer.dataset.themeSwitching = '1'
        syncTheme()
        themeObserver = new MutationObserver(syncTheme)
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-motion'] })

        /* 注入经过三种主题适配与高度/圆角精修的样式规则 */
        const themeStyle = document.createElement('style')
        themeStyle.textContent = composerThemeCss()
        shadow.appendChild(themeStyle)

        /* 2) 把舞台压成「零外框」而不是从 DOM 里摘掉它。
           ⚠️ 不能用 stage.replaceWith(composer)：那会把 React 渲染的节点
           从 DOM 里拿走，React 的树和真实 DOM 就对不上了 —— 之后任何一次
           重渲染（每轮 contextUsage 更新都会）都会抛
           `NotFoundError: Failed to removeChild`，渲染进程直接崩。
           这里只改样式：背景透明、内边距清零、最小高度归零，视觉上和删掉一样。 */
        stage.style.background = 'transparent'
        stage.style.minHeight = '0'
        stage.style.height = 'auto'
        stage.style.padding = '0'
        stage.style.borderRadius = '0'
        stage.style.boxShadow = 'none'

        /* 3) 输入框跟随宿主宽度（官方默认 max-width 768） */
        composer.style.width = '100%'
        composer.style.maxWidth = '100%'

        /* 4) 根节点也不再需要 600px 画布高度 */
        surface.style.minHeight = '0'
        surface.style.height = 'auto'

        /* 5) 隐藏官方那枚上下文圆钮，由本组件自己在同一位置画。
           官方圆钮点开是一张「预计下一次请求 N%」的小卡 —— 那是它自己的
           表述方式，回答不了「上下文被什么吃掉」。把它藏掉、换成我们自己的
           圆钮 + Bencho 点阵面板，位置与尺寸沿用官方（32x32）。
           只藏按钮，不动其它工具：属性选择器精确匹配 aria-label 前缀。 */
        const style = shadow.querySelector('style[data-lbx-hide-ctx]')
        if (!style) {
          const el = document.createElement('style')
          el.setAttribute('data-lbx-hide-ctx', '')
          el.textContent = 'button[aria-label^="Context"]{visibility:hidden!important}'
          shadow.appendChild(el)
        }

        /* 胶囊的环绕光与两级抽屉样式。
           必须在 shadow 内注入：这些类名作用在官方组件渲染的节点上，
           外部样式表穿不进 Shadow DOM。 */
        if (!shadow.querySelector('style[data-lbx-pill]')) {
          const el = document.createElement('style')
          el.setAttribute('data-lbx-pill', '')
          el.textContent = PILL_CSS
          shadow.appendChild(el)
        }
        if (!anchorObserver) {
          anchorObserver = new ResizeObserver(positionContextRing)
          if (host) anchorObserver.observe(host)
          const tools = shadow.querySelector('.composer-model-tools')
          if (tools) anchorObserver.observe(tools)
          const model = shadow.querySelector('.fm-model-trigger')
          if (model) anchorObserver.observe(model)
          anchorMutation = new MutationObserver(positionContextRing)
          anchorMutation.observe(shadow, { childList: true, subtree: true })
          window.addEventListener('resize', positionContextRing)
        }
        positionContextRing()

        if (!overrideObserver) {
          const applyOverrides = () => applyComposerOverrides(shadow, placeholderRef.current)
          overrideObserver = new MutationObserver(applyOverrides)
          overrideObserver.observe(shadow, { childList: true, subtree: true, characterData: true })
          applyOverrides()
        }

        /* ── 核心：绑定内部 Shadow DOM 原生 textarea，实现双向受控与草稿桥接 ── */
        textareaRef.current = textarea
        boundTextarea = textarea
        setTextareaReady(true)
        if (draftRef.current && typeof draftRef.current === 'string') {
          latestTextRef.current = draftRef.current
          writeComposerText(textarea, draftRef.current)
        }

        const handleInput = () => {
          const val = textarea.value
          latestTextRef.current = val
          /* 程序化同步（清空/回填草稿）产生的 input 不是用户操作：
             不能推进输入轮次，否则「刚发送」标记会被自己清空动作作废，
             迟来的 flush 又把已发文字写回草稿。 */
          if (!isProgrammaticWrite()) userInputRef.current?.()
          draftChangeRef.current?.(val)
        }
        const handleBlur = () => {
          flushRef.current?.(textarea.value)
        }
        textarea.addEventListener('input', handleInput)
        textarea.addEventListener('blur', handleBlur)

        /* 输入法守卫：官方组件只看 nativeEvent.isComposing，Safari / 部分中文输入法
           在 compositionend 之后补发的 Enter（keyCode 229 或紧随其后）会被当成发送。
           官方的 onKeyDown 挂在它自己的 React 根节点上（冒泡阶段），
           这里在 textarea 本身截住这次 Enter、不让它冒泡上去 —— 不改官方打包文件。 */
        const ime = createImeTracker()
        const onCompStart = () => ime.start()
        const onCompEnd = () => ime.end()
        const onKeyDownGuard = (e: KeyboardEvent) => {
          if (ime.isImeEnter(e)) {
            e.stopPropagation()
            /* 组字中不 preventDefault：会把输入法的选词确认一起取消。
               组字已结束的余波 Enter 才拦默认行为，免得多插一个换行。 */
            if (!e.isComposing && e.keyCode !== 229) e.preventDefault()
            return
          }
          if (e.key !== 'Enter') return
          const mode = loadSettings().sendKey
          if (e.defaultPrevented || !matchesSendKey(e, mode)) {
            // 换行由原生文本框处理，避免继续冒泡到内置发送逻辑。
            e.stopPropagation()
            return
          }
          if (e.repeat) {
            e.preventDefault()
            e.stopPropagation()
            return
          }
          // 默认模式保留组件自己的发送流程。
          if (mode === 'mod-enter') {
            e.preventDefault()
            e.stopPropagation()
            const text = textarea.value
            if (text.trim()) submitRef.current?.({ text })
          }
        }
        textarea.addEventListener('compositionstart', onCompStart)
        textarea.addEventListener('compositionend', onCompEnd)
        textarea.addEventListener('keydown', onKeyDownGuard, true)
        detachIme = () => {
          textarea.removeEventListener('compositionstart', onCompStart)
          textarea.removeEventListener('compositionend', onCompEnd)
          textarea.removeEventListener('keydown', onKeyDownGuard, true)
          textarea.removeEventListener('input', handleInput)
          textarea.removeEventListener('blur', handleBlur)
        }

        // 强制在 visibility:hidden 且 themeSwitching=1 期间完成首帧样式提交，彻底阻断浅→深过渡闪烁。
        void composer.offsetHeight
        window.clearTimeout(switchTimer)
        switchTimer = window.setTimeout(() => {
          if (!disposed) delete composer.dataset.themeSwitching
        }, 60)

        return true
      }

      /* 先隐藏 → 替换 → 显示，三步在同一帧内完成，用户看不到中间态。
         ⚠️ 但隐藏必须**无论如何都恢复**：官方舞台是 600px 的可见画布，
         我们只替换掉它。若 flatten 失败而 host 仍停在 hidden，
         整个输入框就都不可见、不可点 —— 用户看到一块空白，键盘也无法聚焦
         （真机复现过：textarea 存在但 visibility:hidden，点击落到外层容器）。
         挂载成功、失败和卸载都恢复可见性，限时重试。 */
      host.style.visibility = 'hidden'
      let frames = 0
      let ready = false
      const attempt = () => {
        if (disposed || failed || ready || hostRef.current !== host) return
        try { ready = flatten() } catch { fail('输入框未能初始化。'); return }
        if (!ready) return
        // 挂载成功后马上停止 rAF 与兜底重试，避免对同一输入框重复注册事件与 MutationObserver。
        clearAttempts()
        host.style.visibility = ''
      }
      const onFrame = () => {
        attempt()
        if (!ready && !failed && !disposed && ++frames < 12) frame = requestAnimationFrame(onFrame)
      }
      frame = requestAnimationFrame(onFrame)
      backup = window.setInterval(attempt, 200)
      deadline = window.setTimeout(() => fail('输入框长时间未响应。'), 2500)
    }).catch((error: unknown) => fail(errorMessage(error, '暂时无法加载输入框。')))

    return () => {
      disposed = true
      clearAttempts()
      window.clearTimeout(switchTimer)
      host.style.visibility = ''
      themeObserver?.disconnect()
      anchorObserver?.disconnect()
      anchorMutation?.disconnect()
      overrideObserver?.disconnect()
      cancelAnimationFrame(anchorFrame)
      window.removeEventListener('resize', positionContextRing)
      host.removeAttribute('data-context-anchored')
      if (boundTextarea) {
        flushText(boundTextarea.value)
      }
      detachIme?.()
      detachIme = null
      instanceRef.current?.destroy?.()
      instanceRef.current = null
      textareaRef.current = null
      setTextareaReady(false)
    }
    /* remountTick：停止能力变化时重建官方组件，才能切换发送/停止键。 */
  }, [canStopRef, draftChangeRef, draftRef, flushRef, hostRef, hzRef, instanceRef, latestTextRef,
    modelCbRef, modelsRef, placeholderRef, remountTick, selectedRef, setLocalEffort, setTextareaReady,
    stopRef, submitRef, textareaRef, thinkCbRef, userInputRef])
  return failure?.tick === remountTick ? failure.message : null
}
