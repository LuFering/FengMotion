import { errorMessage } from '@/shared/lib/errorMessage'
import { useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { clearHomeDraft, readHomeDraft, writeHomeDraft } from '@/features/home/model/homeDraft'
import { prepareEngineSelection, useResolvedEngineSelection } from '@/features/harness/model/selection'
import { shortenDir } from '@/features/home/model/homeFormat'
import { attachmentKindOf, type HomeAttachmentKind } from '@/features/home/model/attachmentKind'
import { HomeComposer } from '@/features/home/components/HomeComposer'
import { homeSendGate, queuedSendOutcome } from '@/features/home/model/homeSendGate'
import type { UploadPurpose } from '@/features/chat/model/uploadPurpose'
import { toast } from '@/shared/lib/toast'
import { HeroStage } from '@/features/home/components/HeroStage'

const MIST_PHRASES = [
  '做一条 15 秒香水广告，画面简洁、有质感',
  '做一个雨夜重逢的故事短片，氛围温暖',
  '把我的旅行素材剪成一条节奏轻快的短视频',
  '参考这条片子的风格，做一段音乐视觉动画',
  '做一条 30 秒科普视频，讲清什么是 Token',
  '把这段字幕放大一点，其他画面保持不变',
]

export type Attachment = { id: number; file: File; name: string; size: number; kind: HomeAttachmentKind; previewUrl?: string; purpose?: 'reference' }

/** 工作目录条目：label 是显示名（目录名），path 是完整路径（演示态可为 ~ 前缀示意） */
export interface Workdir { label: string; path: string }

/** 发送时交给上层的上下文：草稿 + 这次用的工作目录 + 引擎 */
export interface StartPayload {
  intent: 'create' | 'chat'
  draft: string
  attachments: { file: File; kind: 'file' | 'image' | 'video'; purpose?: 'reference' }[]
  workdir: { label: string; path: string } | null
  harness: { id: string; name: string; model: string; reasoningEffort?: string }
}

/** 结合后端模型目录的 reasoningEfforts 收敛档位：新模型明确不支持时清空。 */
// oxlint-disable-next-line react/only-export-components
export function resolveEffectiveReasoningEffort(
  effort: string | undefined,
  models: ReadonlyArray<{ id: string; reasoningEfforts?: string[] }>,
  modelId: string,
): string | undefined {
  const trimmed = effort?.trim()
  if (!trimmed) return undefined
  const target = models.find((m) => m.id === modelId)
  if (!target || target.reasoningEfforts === undefined) return trimmed
  return target.reasoningEfforts.includes(trimmed) ? trimmed : undefined
}

export function Home(props: {
  skipEntrance?: boolean
  onStart?: (payload: StartPayload) => Promise<void | false>
  /** 真实项目列表 —— 工作目录下拉的目录来自它，路径与项目一一对应 */
  projects?: { id: string; name: string; path: string }[]
}) {
  const [ready, setReady] = useState(!!props.skipEntrance)
  /* 草稿往返：离开首页再回来，输入、附件与所选项目还在（见 homeDraft）；发送成功才清空 */
  const [restoredDraft] = useState(() => readHomeDraft<Attachment>())
  const [draft, setDraft] = useState(restoredDraft.text)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState('')
  const [menu, setMenu] = useState<null | 'workdir' | 'add' | 'harness'>(null)
  /* 工作目录。真实链路按 docs/dev/前后端协议 与后端 workspace 包的规划走：
     Electron 主进程 dialog.showOpenDialog（DSH 的 dsh-desktop:directory-pick 同款），
     前端只经适配器拿「显示名 + 路径」。
     列表 = 真实项目目录（上层传入，路径能对上项目，发送后会话才挂得进去）
          + 用户手动添加的目录（演示态存 localStorage；对不上项目就落未分组）。
     ⚠️ 不能再用虚构路径当种子：`~/workspace/fengmotion` 与项目真实路径对不上，
        选了目录发送，会话照样进未分组 —— 那等于目录选择器是假的。 */
  const [extraDirs, setExtraDirs] = useState<Workdir[]>(() => {
    try {
      const saved = localStorage.getItem('fengmotion:workdirs')
      if (saved) {
        const parsed: unknown = JSON.parse(saved)
        if (Array.isArray(parsed)) return parsed.filter((d): d is Workdir => !!d && typeof d.path === 'string' && typeof d.label === 'string')
      }
    } catch { /* localStorage 不可用则没有额外目录 */ }
    return []
  })
  const workdirs = useMemo<Workdir[]>(() => {
    const base = (props.projects ?? []).map((p) => ({ label: p.name, path: p.path }))
    const seen = new Set(base.map((d) => d.path))
    return [...base, ...extraDirs.filter((d) => !seen.has(d.path))]
  }, [props.projects, extraDirs])
  /* 首页初始化一律「未选择工作目录」：不继承上次的选择。
     这样「不选目录直接发送 → 会话落进未分组」这条路径才成立；
     目录列表本身仍持久化（用户不必每次重新录入）。
     例外是草稿往返：还没发出就离开首页，回来时所选项目随草稿一起恢复；发送成功后清空，下次照旧从未选择开始。 */
  const [workdirPath, setWorkdirPath] = useState<string | null>(restoredDraft.workdirPath)
  const dirInputRef = useRef<HTMLInputElement>(null)
  const currentWorkdir = workdirs.find((d) => d.path === workdirPath) ?? null
  const addWorkdir = (label: string, path: string) => {
    setExtraDirs((list) => {
      const next = list.some((d) => d.path === path) ? list : [...list, { label, path }]
      try { localStorage.setItem('fengmotion:workdirs', JSON.stringify(next)) } catch { /* 忽略持久化失败 */ }
      return next
    })
    setWorkdirPath(path)
  }
  const selectWorkdir = (path: string) => {
    setWorkdirPath(path)
    setMenu(null)
  }
  const [attachments, setAttachments] = useState<Attachment[]>(restoredDraft.attachments)
  const nextAttachment = useRef(Math.max(0, ...restoredDraft.attachments.map(item => item.id)) + 1)
  const attachmentsRef = useRef(attachments)
  useEffect(() => { attachmentsRef.current = attachments }, [attachments])
  useEffect(() => { writeHomeDraft({ text: draft, attachments, workdirPath }) }, [draft, attachments, workdirPath])
  useEffect(() => () => {
    const retained = new Set(
      readHomeDraft<Attachment>().attachments
        .map((a) => a.previewUrl)
        .filter((u): u is string => Boolean(u)),
    )
    for (const att of attachmentsRef.current) {
      if (att.previewUrl && !retained.has(att.previewUrl)) URL.revokeObjectURL(att.previewUrl)
    }
  }, [])
  const engineSelection = useHarnessSelection()
  const harnessId = engineSelection.harness
  const model = engineSelection.model ?? ''
  /** 统一引擎解析 + ACP 懒加载模型强度。 */
  const { probe, resolved } = useResolvedEngineSelection(engineSelection)

  const [phraseIndex, setPhraseIndex] = useState(0)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const moduleRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const imageRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLInputElement>(null)
  const [reduced, setReduced] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce')
  const [hidden, setHidden] = useState(() => document.documentElement.dataset.windowInactive === 'true')
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    let timer: number
    const wake = () => {
      window.clearTimeout(timer)
      const inactive = document.documentElement.dataset.windowInactive === 'true'
      setHidden(inactive)
      setIdle(false)
      if (!inactive) timer = window.setTimeout(() => setIdle(true), 12_000)
    }
    wake()
    const events = ['fm-window-activity', 'pointermove', 'pointerdown', 'keydown']
    events.forEach(name => window.addEventListener(name, wake))
    return () => {
      window.clearTimeout(timer)
      events.forEach(name => window.removeEventListener(name, wake))
    }
  }, [])

  useEffect(() => {
    document.documentElement.classList.add('home-one-page')
    document.body.classList.add('home-one-page')
    return () => {
      document.documentElement.classList.remove('home-one-page')
      document.body.classList.remove('home-one-page')
    }
  }, [])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => {
      const reduce = mq.matches || document.documentElement.dataset.motion === 'reduce'
      setReduced(reduce)
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
    mq.addEventListener('change', sync)
    return () => { mq.removeEventListener('change', sync); observer.disconnect() }
  }, [])

  /* 减弱动效或页面隐藏时示例句不轮换：后台零无效定时器触发 */
  useEffect(() => {
    if (draft || attachments.length || reduced || hidden || idle) return
    const id = window.setInterval(() => {
      setPhraseIndex((i) => (i + 1) % MIST_PHRASES.length)
    }, 4800)
    return () => window.clearInterval(id)
  }, [draft, attachments.length, reduced, hidden, idle])

  useEffect(() => {
    const el = taRef.current
    if (!el) return
    const resize = () => {
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, 172) + 'px'
    }
    resize()
    if (!el.parentElement || typeof ResizeObserver === 'undefined') return
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      resize()
    })
    observer.observe(el.parentElement)
    return () => observer.disconnect()
  }, [draft])

  // 点击当前菜单及其触发器以外的区域即关闭，Esc 归焦到原按钮。
  useEffect(() => {
    // 附件、项目和技能由共享下拉菜单管理焦点及关闭行为。
    if (menu !== 'harness') return
    const trigger = '.hf-harness'
    const dismissOutside = (event: Event) => {
      const wrapper = moduleRef.current?.querySelector(trigger)?.parentElement
      if (event.target instanceof Node && !wrapper?.contains(event.target)) setMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      moduleRef.current?.querySelector<HTMLButtonElement>(trigger)?.focus({ preventScroll: true })
      setMenu(null)
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    // 在菜单内的悬浮提示消费 Esc 之前关闭目录并归还焦点。
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [menu])

  const [dragging, setDragging] = useState(false)
  /* 按 MIME 判类型：拖放和粘贴拿不到 input 的 accept，只能看 File.type */
  /** 统一的附件入列口：文件选择、拖放、粘贴都走这里，上限 6 个。
      类型以文件本身为准（attachmentKindOf）：从「文件」入口选的 png 也是图片，要显示缩略图。 */
  const addFiles = (files: File[], forced?: Attachment['kind']) => {
    if (!files.length) return
    const remaining = Math.max(0, 6 - attachments.length)
    if (files.length > remaining) toast('最多添加 6 个附件，另有 ' + (files.length - remaining) + ' 个未添加')
    const picked = files.slice(0, remaining).map((f) => {
      const kind = attachmentKindOf(f, forced)
      return { id: nextAttachment.current++, file: f, name: f.name, size: f.size, kind, previewUrl: kind !== 'file' ? URL.createObjectURL(f) : undefined }
    })
    setAttachments((prev) => {
      const next = [...prev, ...picked]
      for (const dropped of next.slice(6)) if (dropped.previewUrl) URL.revokeObjectURL(dropped.previewUrl)
      return next.slice(0, 6)
    })
  }

  const pickFiles = (kind: Attachment['kind']) => (e: ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(e.target.files ?? []), kind)
    e.target.value = ''
    setMenu(null)
  }

  const removeAttachment = (id: number) =>
    setAttachments((prev) => prev.filter((a) => {
      const hit = a.id === id
      if (hit && a.previewUrl) URL.revokeObjectURL(a.previewUrl)
      return !hit
    }))

  /** 附件用途：缺省（用于画面 / 用作音频）⇄ 仅参考；随交接带到对话页（见 model/uploadPurpose） */
  const setAttachmentPurpose = (id: number, purpose: UploadPurpose) =>
    setAttachments((prev) => prev.map((a) => (a.id === id
      ? { ...a, purpose: purpose === 'reference' ? 'reference' : undefined }
      : a)))

  /* 同步守卫：同一帧里连点几次时，state 里的 starting 还是旧值，
     后几次会被上层挡掉并立刻返回，它们的 finally 会把「正在准备」提前收掉、按钮重新可点。
     用 ref 让后到的点击直接忽略，提示与禁用态只跟第一次准备走。 */
  const startingRef = useRef(false)
  const [queuedSend, setQueuedSend] = useState(false)
  const waiting = useRef<AbortController | null>(null)
  const cancelQueuedSend = () => {
    waiting.current?.abort()
    taRef.current?.focus({ preventScroll: true })
  }
  // 草稿、附件、引擎或项目变化后，旧的发送意愿随即失效，取消时保留编辑内容。
  useLayoutEffect(() => () => waiting.current?.abort(), [draft, attachments, harnessId, model, engineSelection.reasoningEffort, workdirPath])
  const send = async () => {
    if (starting || startingRef.current || waiting.current) return
    if (!draft.trim() && !attachments.length) return
    let selected = resolved
    const gate = homeSendGate(harnessState.state)
    const waitingForOptions = resolved.isAcp && !!resolved.requestedEffort && !resolved.effortKnown
      && (resolved.optionState === 'idle' || resolved.optionState === 'loading')
    if (gate === 'queue' || (gate === 'send' && (resolved.catalog.state === 'loading' || waitingForOptions))) {
      const controller = new AbortController()
      waiting.current = controller
      setStartError('')
      setQueuedSend(true)
      const result = await prepareEngineSelection(engineSelection, controller.signal)
      waiting.current = null
      setQueuedSend(false)
      if (controller.signal.aborted || !result) return
      const harnessState = result.availability
      if (queuedSendOutcome(harnessState.state).kind !== 'send') return
      selected = result
    }
    if (gate === 'blocked') {
      toast(`${harness.name} 未接入：不会创建任务，请切回已配置引擎。`)
      return
    }
    if (selected.blockReason) {
      setStartError(selected.blockReason)
      return
    }
    if (currentWorkdir && !props.projects?.some((project) => project.path === currentWorkdir.path)) {
      setStartError('这个目录尚未关联视频项目。请在目录菜单选择“发送时新建项目”或一个已有项目。')
      return
    }
    /* 点「开始」即发送：上层建好项目/会话后切到对话页，附件就绪即自动发出这一条；
       引擎不可用、附件失败或发送报错时停在对话页，草稿与附件保留。 */
    if (props.onStart && (draft.trim() || attachments.length)) {
      startingRef.current = true
      setStarting(true)
      setStartError('')
      try {
        const accepted = await props.onStart({
          intent: 'create',
          draft,
          attachments: attachments.map(({ file, kind, purpose }) => ({ file, kind, ...(purpose ? { purpose } : {}) })),
          workdir: currentWorkdir,
          harness: {
            id: selected.harnessId,
            name: selected.brand.name,
            model: selected.requestModel ?? '',
            ...(selected.effectiveEffort ? { reasoningEffort: selected.effectiveEffort } : {}),
          },
        })
        if (accepted === false) return
        /* 已交给对话页（失败时由对话页保留草稿与附件）：首页这份到此清空并释放本地预览 URL */
        clearHomeDraft()
        for (const att of attachments) {
          if (att.previewUrl) URL.revokeObjectURL(att.previewUrl)
        }
        setAttachments([])
      } catch (error) {
        setStartError(errorMessage(error, '准备失败，请重试。输入内容仍保留。'))
      } finally { startingRef.current = false; setStarting(false) }
      return
    }
    toast('演示输入框：发送未接入，未创建任务。')
  }

  const harness = resolved.brand
  const harnessState = resolved.availability
  /* 探测中不算「未接入」：按钮可点，点了先排队（见 homeSendGate） */
  const notReady = homeSendGate(harnessState.state) === 'blocked'
  const phrase = MIST_PHRASES[phraseIndex]
  const phraseChunks = phrase.match(/.{1,3}/gu) ?? [phrase]

  return (
    <div className="hf-page" data-ready={ready || reduced || undefined} data-static={reduced || undefined}>

      <section className="hf-hero">
        <div className="hf-media">
          <div className="hf-left-module" ref={moduleRef}>
            <input ref={fileRef} type="file" multiple hidden onChange={pickFiles('file')} />
            {/* 选文件夹：浏览器里 webkitdirectory 拿不到绝对路径（这是 Electron 主进程
                dialog.showOpenDialog 才有的能力，见 DSH dsh-desktop:directory-pick）。
                演示阶段先用名字兜底并如实提示；接入桌面壳后这里整个换掉。 */}
            <input ref={dirInputRef} type="file" {...({ webkitdirectory: "" } as Record<string, string>)} hidden
                   onChange={(e) => {
                     const dirName = e.target.files?.[0]?.webkitRelativePath?.split('/')[0]
                     if (dirName) addWorkdir(dirName, `~/${dirName}`)
                     setMenu(null)
                     toast(dirName
                       ? `已添加「${shortenDir(dirName)}」（浏览器演示：完整路径要等桌面版）`
                       : '浏览器里拿不到文件夹路径，桌面版才能直接选择')
                     e.target.value = ''
                   }} />
            <input ref={imageRef} type="file" accept="image/*" multiple hidden onChange={pickFiles('image')} />
            <input ref={videoRef} type="file" accept="video/*" multiple hidden onChange={pickFiles('video')} />
            <div className="hf-brandline">
              <img src="./assets/brand/fengmotion-mark.png" alt="" />
              <span className="hf-brandname">FengMotion</span>
              <span className="hf-brandsep" aria-hidden="true">|</span>
              {/* 首页只做一件事：带着需求开始创作。不再提供「先聊想法」的切换菜单。 */}
              <span className="hf-brandstart">开始创作</span>
            </div>
            <HomeComposer
              projectId={props.projects?.find((project) => project.path === currentWorkdir?.path)?.id ?? null}
              addFiles={addFiles}
              attachments={attachments}
              currentWorkdir={currentWorkdir}
              dirInputRef={dirInputRef}
              draft={draft}
              dragging={dragging}
              fileRef={fileRef}
              imageRef={imageRef}
              menu={menu}
              notReady={notReady}
              queuedSend={queuedSend}
              cancelQueuedSend={cancelQueuedSend}
              phrase={phrase}
              phraseChunks={phraseChunks}
              probe={probe}
              removeAttachment={removeAttachment}
              resolved={resolved}
              setAttachmentPurpose={setAttachmentPurpose}
              selectWorkdir={selectWorkdir}
              send={send}
              setDraft={setDraft}
              setDragging={setDragging}
              setMenu={setMenu}
              setWorkdirPath={setWorkdirPath}
              startError={startError}
              starting={starting}
              taRef={taRef}
              videoRef={videoRef}
              workdirs={workdirs}
            />
          </div>
        </div>

        <div className="hf-copy">
          <HeroStage skipEntrance={props.skipEntrance} reduced={reduced} hidden={hidden} idle={idle}
                     onReady={() => setReady(true)} />
        </div>
      </section>
    </div>
  )
}
