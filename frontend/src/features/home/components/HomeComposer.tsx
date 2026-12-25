import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { NOTICE_ICONS } from '@/shared/lib/status'
import { Button } from '@/shared/ui/button'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { loadSettings, subscribeSettings } from '@/features/settings/model/settings-model'
import type * as React from 'react'
import { fmtSize, shortenDir } from '@/features/home/model/homeFormat'
import {
  describeHarnessReason,
  formatEffortLabel,
  isSameHarnessId,
  normalizeHarnessId,
  type Harness,
} from '@/features/harness/model/harnesses'
import {
  AVAILABILITY_LABEL,
  matchHarness,
  type HarnessAvailability,
  type HarnessProbe,
  type modelsOf,
} from '@/features/harness/hooks/useHarnesses'
import { formatSelectionSummary, type ResolvedEngineSelection } from '@/features/harness/model/selection'
import type { Attachment, Workdir } from '@/features/home/Home'
import { useImeGuard } from '@/features/chat/hooks/composer/useImeGuard'
import { UploadPurposeSelect } from '@/features/chat/components/UploadPurposeSelect'
import { SkillPicker } from '@/features/skills/components/SkillPicker'
import { HOME_KEY } from '@/features/skills/model/skillChoice'
import { FILM_UPLOAD_MIME } from '@/features/chat/model/sendRequest'
import type { UploadPurpose } from '@/features/chat/model/uploadPurpose'
import { useHomeMorphMenu } from '@/features/home/hooks/useHomeMorphMenu'

const HOME_STARTERS = [
  { label: '香水广告', prompt: '做一条 15 秒香水广告，画面简洁、有质感' },
  { label: '雨夜短片', prompt: '做一个雨夜重逢的故事短片，氛围温暖' },
  { label: '旅行快剪', prompt: '把我的旅行素材剪成一条节奏轻快的短视频' },
  { label: '科普动画', prompt: '做一条 30 秒科普视频，讲清什么是 Token' },
] as const

/** 只滚动模型目录，不能让滚轮或键盘把整张输入卡推离视口。 */
function revealHarnessItem(element: HTMLElement) {
  const scroll = element.closest<HTMLElement>('.hf-hp-scroll')
  const header = element.closest('.hf-hp-pane')?.querySelector<HTMLElement>('.hf-hp-head')
  if (!scroll || !header) return
  const item = element.closest<HTMLElement>('.hf-hp-modelwrap') ?? element
  const top = item.offsetTop - header.offsetHeight - 4
  const bottom = item.offsetTop + item.offsetHeight + 4 - scroll.clientHeight
  if (scroll.scrollTop > top) scroll.scrollTop = top
  else if (scroll.scrollTop < bottom) scroll.scrollTop = Math.min(top, bottom)
}

/** 方向键只浏览引擎和模型，按 Enter 确认。分段单选组沿用原生单选键盘行为。 */
function navigateHarness(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return
  const target = event.target as HTMLElement
  const pane = target.closest('.hf-hp-pane[data-active]')
  if (!pane || target.matches('input')) return
  const group = target.closest('[role="radiogroup"]')
  if (!group && event.key === 'ArrowLeft' && pane.querySelector('.hf-hp-back')) {
    event.preventDefault()
    pane.querySelector<HTMLButtonElement>('.hf-hp-back')?.click()
    return
  }
  if (!group && event.key === 'ArrowRight' && target.matches('[role="option"]') && !pane.querySelector('.hf-hp-back')) {
    event.preventDefault()
    target.click()
    return
  }
  const items = Array.from((group ?? pane).querySelectorAll<HTMLButtonElement>(group ? '[role="radio"]' : '[role="option"]:not(:disabled)'))
  if (!items.length) return
  const current = items.indexOf(target as HTMLButtonElement)
  let next: number
  if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.length - 1
  else if (event.key === 'ArrowDown' || (group && event.key === 'ArrowRight')) next = (current + 1) % items.length
  else if (event.key === 'ArrowUp' || (group && event.key === 'ArrowLeft')) next = current <= 0 ? items.length - 1 : current - 1
  else return
  event.preventDefault()
  items[next].focus({ preventScroll: true })
  revealHarnessItem(items[next])
  if (group) items[next].click()
}

export interface HomeComposerProps {
  projectId?: string | null
  addFiles: (files: File[], forced?: Attachment['kind']) => void
  attachments: Attachment[]
  currentWorkdir: Workdir | null
  dirInputRef: React.RefObject<HTMLInputElement | null>
  displayHarnesses: Harness[]
  draft: string
  dragging: boolean
  effectiveModel: string
  fileRef: React.RefObject<HTMLInputElement | null>
  harness: Harness
  harnessId: string
  harnessPane: string | null
  harnessState: { state: HarnessAvailability; note: string | null }
  harnessStateOf: (id: string) => { state: HarnessAvailability; note: string | null }
  imageRef: React.RefObject<HTMLInputElement | null>
  menu: 'workdir' | 'add' | 'harness' | null
  modelsOfHarness: (id: string) => ReturnType<typeof modelsOf>
  notReady: boolean
  /** 引擎还在探测：不算未接入，发送键可点 */
  engineChecking: boolean
  /** 探测中点了「开始」，正在等探测结论后自动发送 */
  queuedSend: boolean
  cancelQueuedSend: () => void
  phrase: string
  phraseChunks: RegExpMatchArray
  probe: HarnessProbe & {
    refresh: (force?: boolean) => Promise<void>
    refreshHarness: (harnessId: string) => Promise<void>
    ensureModelOptions: (harnessId: string, modelId: string, options?: { force?: boolean }) => Promise<void>
  }
  readyCount: number
  removeAttachment: (id: number) => void
  resolved: ResolvedEngineSelection
  /** 附件用途切换（仅参考 ⇄ 缺省） */
  setAttachmentPurpose: (id: number, purpose: UploadPurpose) => void
  selectWorkdir: (path: string) => void
  send: () => Promise<void>
  setDraft: React.Dispatch<React.SetStateAction<string>>
  setDragging: React.Dispatch<React.SetStateAction<boolean>>
  setHarnessId: (harness: string) => void
  setHarnessPane: React.Dispatch<React.SetStateAction<string | null>>
  setMenu: React.Dispatch<React.SetStateAction<'workdir' | 'add' | 'harness' | null>>
  setModel: (model: string) => void
  setReasoningEffort: (effort: string) => void
  setWorkdirPath: React.Dispatch<React.SetStateAction<string | null>>
  startError: string
  starting: boolean
  taRef: React.RefObject<HTMLTextAreaElement | null>
  videoRef: React.RefObject<HTMLInputElement | null>
  workdirPath: string | null
  workdirs: Workdir[]
}

/** 首页的需求输入框：文字与附件输入、工作目录选择、执行引擎与模型设置、发送按钮及下方的状态提示。 */
export function HomeComposer({ projectId, addFiles, attachments, currentWorkdir, dirInputRef, displayHarnesses, draft, dragging, effectiveModel, fileRef, harness, harnessId, harnessPane, harnessState, harnessStateOf, imageRef, menu, modelsOfHarness, notReady, engineChecking, queuedSend, cancelQueuedSend, phrase, phraseChunks, probe, readyCount, removeAttachment, resolved, setAttachmentPurpose, selectWorkdir, send, setDraft, setDragging, setHarnessId, setHarnessPane, setMenu, setModel, setReasoningEffort, setWorkdirPath, startError, starting, taRef, videoRef, workdirPath, workdirs }: HomeComposerProps) {
  const ime = useImeGuard()
  const sendKey = useSyncExternalStore(
    subscribeSettings,
    () => loadSettings().sendKey,
    () => 'enter' as const,
  )
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
  const [preview, setPreview] = useState('')
  const [collapsedModel, setCollapsedModel] = useState<string | null>(null)
  const [modelSearch, setModelSearch] = useState('')
  const addBtnRef = useRef<HTMLButtonElement>(null)
  const addMenuRef = useRef<HTMLDivElement>(null)
  const wdBtnRef = useRef<HTMLButtonElement>(null)
  const wdMenuRef = useRef<HTMLDivElement>(null)
  const harnessBtnRef = useRef<HTMLButtonElement>(null)
  const harnessPopRef = useRef<HTMLDivElement>(null)

  const addMorph = useHomeMorphMenu(menu === 'add', addBtnRef, addMenuRef, 'left')
  const wdMorph = useHomeMorphMenu(menu === 'workdir', wdBtnRef, wdMenuRef, 'left')
  const harnessMorph = useHomeMorphMenu(menu === 'harness', harnessBtnRef, harnessPopRef, 'right')

  const modelInvalid = resolved.modelInvalid
  const engineTone = harnessState.state === 'misconfigured' ? 'error' : 'warn'
  const sendDisabled = starting || queuedSend || notReady || modelInvalid || (!draft.trim() && !attachments.length)
  const busySending = starting || queuedSend
  const hasInput = Boolean(draft) || attachments.length > 0
  const previewText = !hasInput && !notReady && !busySending ? preview : ''
  const suggestion = previewText || (attachments.length ? '想怎么使用这些素材？' : phrase)
  const catalog = modelsOfHarness(harnessId)
  const readingModels = catalog.state === 'loading' && !notReady
  const fullSummary = formatSelectionSummary(resolved)
  const compactSummary = formatSelectionSummary(resolved, { compact: true })
  const refreshEngines = () => { void probe.refresh(true) }
  const refreshActiveEngine = () => { void probe.refreshHarness(harnessId) }
  const efforts = resolved.availableEfforts
  const hasEffortDrawer = resolved.availability.state === 'available' && catalog.state === 'ready'
    && !modelInvalid
    && (efforts.length > 0 || (resolved.isAcp && (resolved.optionState === 'loading' || resolved.optionState === 'failed')))
  const hasDefaultEffort = efforts.some((v) => v.toLowerCase() === 'default')
  const effortOptions = efforts.length > 0
    ? [
        ...(hasDefaultEffort ? [] : [{ value: '', label: '默认' }]),
        ...efforts.map((value) => ({ value, label: formatEffortLabel(value) })),
      ]
    : []
  const expandedModel = harnessPane !== null && hasEffortDrawer && collapsedModel !== effectiveModel ? effectiveModel : null
  const filteredModels = !modelSearch.trim()
    ? catalog.models
    : catalog.models.filter((m) => {
        const needle = modelSearch.trim().toLowerCase()
        return m.id.toLowerCase().includes(needle) || (m.label ?? '').toLowerCase().includes(needle)
      })

  useLayoutEffect(() => {
    if (menu !== 'harness') return
    const pane = harnessPopRef.current?.querySelector('.hf-hp-pane[data-active]')
    const item = pane?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]:not(:disabled), .hf-hp-empty button:not(:disabled)')
      ?? pane?.querySelector<HTMLButtonElement>('.hf-hp-back, [role="option"]:not(:disabled)')
    if (!item) return
    item.focus({ preventScroll: true })
    revealHarnessItem(item)
  }, [menu, harnessPane, effectiveModel, expandedModel, catalog.models.length])

  return (
    <div className="hf-sample" onKeyDown={e => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || menu || !queuedSend) return
      e.stopPropagation()
      cancelQueuedSend()
    }}>
      <div className="hf-composer" data-drag={dragging || undefined}
           inert={starting}
           style={{ '--brand': harness.color } as React.CSSProperties}
           onMouseDown={(e) => {
             const target = e.target as HTMLElement
             if (target.closest('button, a, input, textarea, select, [role="dialog"], .hf-menu, .hf-chip')) return
             e.preventDefault()
             taRef.current?.focus()
           }}
           onDragOver={(e) => {
             if (starting) return
             if (!e.dataTransfer.types.includes('Files')) return
             e.preventDefault()
             setDragging(true)
           }}
           onDragLeave={(e) => {
             /* 只有真正离开 composer 才收高亮，避免掠过子元素时闪 */
             if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
             setDragging(false)
           }}
           onDrop={(e) => {
             e.preventDefault()
             if (starting) return
             setDragging(false)
             const files = Array.from(e.dataTransfer.files ?? [])
             if (!files.length) return
             addFiles(files)
             setMenu(null)
           }}>
        {dragging && (
          <div className="hf-dropmask" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M12 16V4m0 0-4 4m4-4 4 4M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1" /></svg>
            <span>{attachments.length >= 6 ? '已满 6 个附件，请先移除一项' : '松手添加为附件'}</span>
          </div>
        )}
        {attachments.length > 0 && (
          <div className="hf-chips">
            <div className="hf-chip-summary" role="status">
              <span>附件 {attachments.length} / 6</span>
              <span>{fmtSize(attachments.reduce((sum, item) => sum + item.size, 0))}</span>
            </div>
            {attachments.map((a) => (
              <span className="hf-chip" key={a.id}>
                <span className="hf-chip-media" data-kind={a.kind}>
                  {a.previewUrl && (a.kind === 'video'
                    ? <video className="hf-chip-thumb" src={a.previewUrl} muted playsInline preload="metadata" aria-hidden="true"
                             onLoadedData={event => { event.currentTarget.dataset.ready = 'true' }} />
                    : <img className="hf-chip-thumb" src={a.previewUrl} alt=""
                           onLoad={event => { event.currentTarget.dataset.ready = 'true' }} />)}
                  <svg className="hf-chip-icon" viewBox="0 0 24 24" aria-hidden="true">
                    {a.kind === 'image'
                      ? <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="M4 17l5-4 4 3 3-2 4 3" /></>
                      : a.kind === 'video'
                        ? <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10 9l5 3-5 3z" /></>
                        : <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>}
                  </svg>
                </span>
                <span className="hf-chip-meta">
                  <span className="hf-chip-name" title={a.name}>{a.name}</span>
                  <span className="hf-chip-size">{fmtSize(a.size)}</span>
                </span>
                {FILM_UPLOAD_MIME.has(a.file.type) && (
                  <UploadPurposeSelect name={a.name} mimeType={a.file.type} purpose={a.purpose}
                                       disabled={starting}
                                       onChange={(p) => setAttachmentPurpose(a.id, p)} />
                )}
                <Button variant="ghost" size="icon-xs" className="hf-chip-del" type="button" onClick={() => removeAttachment(a.id)} aria-label={`移除 ${a.name}`}>
                  <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </Button>
              </span>
            ))}
          </div>
        )}
        <div className="hf-ta">
          <textarea ref={taRef} rows={1} value={draft}
                    disabled={starting}
                    placeholder=""
                    onChange={(e) => setDraft(e.target.value)}
                    onPaste={(e) => {
                      /* 截图粘贴 / 复制文件：有文件就走附件，纯文本交给默认行为 */
                      const files = Array.from(e.clipboardData?.files ?? [])
                      if (!files.length) return
                      e.preventDefault()
                      addFiles(files)
                    }}
                    {...ime.compositionProps}
                    onKeyDown={(e) => {
                      /* 空输入时按 Tab 一键采纳当前动态示例短语 */
                      if (e.key === 'Tab' && !e.shiftKey && !hasInput && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && phrase) {
                        e.preventDefault()
                        setDraft(suggestion)
                        requestAnimationFrame(() => {
                          const el = taRef.current
                          if (el) { el.focus(); el.setSelectionRange(suggestion.length, suggestion.length) }
                        })
                        return
                      }
                      /* 发送快捷键跟随设置（Enter 或 Ctrl/⌘+Enter）；输入法组字中的 Enter 一律不发送 */
                      const shouldSubmit = sendKey === 'mod-enter'
                        ? (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !ime.isImeEnter(e))
                        : ime.isSubmitEnter(e)
                      if (shouldSubmit) {
                        e.preventDefault()
                        if (!sendDisabled) void send()
                      }
                    }}
                    aria-label="描述你想做的视频" />
          {!draft && (
            <div className="hf-ph" aria-hidden="true" key={suggestion} data-preview={!!previewText || undefined}>
              {previewText || attachments.length ? suggestion : phraseChunks.map((chunk, i) => (
                <span key={`${phrase}-${i}`} style={{ animationDelay: `${60 + i * 85}ms` }}>
                  {chunk}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="hf-toolbar">
          <div className="hf-btnwrap">
            <button ref={addBtnRef} className="hf-ibtn" type="button" title="添加附件"
                    aria-expanded={menu === 'add'} data-open={menu === 'add' || undefined}
                    onClick={() => setMenu(menu === 'add' ? null : 'add')}>
              <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
            </button>
            {addMorph.mounted && (
              <div ref={addMenuRef} className="hf-menu"
                   inert={menu !== 'add' || undefined}>
                {/* 单行样式：左侧类型图标 + 名称，不接受更长的解释文字 */}
                <button type="button" onClick={() => fileRef.current?.click()}>
                  <span className="hf-mi-badge" data-kind="file" aria-hidden="true">
                    <svg className="hf-mi" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>
                  </span>
                  <span>文件</span>
                </button>
                <button type="button" onClick={() => imageRef.current?.click()}>
                  <span className="hf-mi-badge" data-kind="image" aria-hidden="true">
                    <svg className="hf-mi" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="M4 17l5-4 4 3 3-2 4 3" /></svg>
                  </span>
                  <span>图片</span>
                </button>
                <button type="button" onClick={() => videoRef.current?.click()}>
                  <span className="hf-mi-badge" data-kind="video" aria-hidden="true">
                    <svg className="hf-mi" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10 9l5 3-5 3z" /></svg>
                  </span>
                  <span>视频</span>
                </button>
              </div>
            )}
          </div>
          <div className="hf-modewrap" data-open={menu === 'workdir' || undefined}>
            <button ref={wdBtnRef} className="hf-modechip hf-workdir-chip" type="button" aria-expanded={menu === 'workdir'} data-unset={currentWorkdir ? undefined : true}
                    disabled={starting} onClick={() => setMenu(menu === 'workdir' ? null : 'workdir')}>
              <svg className="hf-folder" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
              {/* 按钮显示当前目录名（超长截到 6 个字符加省略号），未选时才是「工作目录」 */}
              <span title={currentWorkdir ? currentWorkdir.path : undefined}>
                {currentWorkdir ? shortenDir(currentWorkdir.label) : '新建项目'}
              </span>
              <svg className="hf-chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></svg>
            </button>
            {wdMorph.mounted && (
              <div ref={wdMenuRef} className="hf-menu hf-workdir-menu"
                   inert={menu !== 'workdir' || undefined}>
                <div className="hf-wd-list">
                  <button type="button" className={workdirPath === null ? 'is-sel' : undefined} onClick={() => { setWorkdirPath(null); setMenu(null) }}>
                    <span>发送时新建项目</span>
                    <span className="hf-ck">✓</span>
                  </button>
                  {workdirs.map((d) => (
                    <button key={d.path} type="button" className={workdirPath === d.path ? 'is-sel' : undefined}
                            title={d.path}
                            onClick={() => selectWorkdir(d.path)}>
                      <svg className="hf-wd-folder" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
                      <span>{d.label}</span><span className="hf-ck">✓</span>
                    </button>
                  ))}
                </div>
                <div className="hf-wd-sep" />
                <button type="button" className="hf-wd-add" onClick={() => dirInputRef.current?.click()}>
                  <svg className="hf-wd-plus" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                  <span>添加工作目录…</span>
                </button>
              </div>
            )}
          </div>
          {/* 技能选择：没有已启用的技能时不出现（见 SkillPicker） */}
          <SkillPicker choiceKey={HOME_KEY} projectId={projectId} disabled={starting} />
          <span className="hf-spacer" />
          <div className="hf-send-group">
            <span className="hf-count" data-show={draft.length >= 1 ? '' : undefined}>{Array.from(draft).length} 字</span>
            <div className="hf-btnwrap hf-harnesswrap"
                 data-connected={harnessState.state === 'available' && !modelInvalid || undefined}
                 style={{ '--brand': harness.color } as React.CSSProperties}>
              {/* 引擎按钮：折叠展示「引擎 · 模型 · 强度」，窄窗优先保留模型名；不可用或模型失效明确提示 */}
              <button ref={harnessBtnRef} className="hf-harness" type="button" aria-haspopup="dialog"
                      aria-label={['切换执行引擎', fullSummary].join(' ').trim()}
                      data-off={notReady || modelInvalid || undefined} data-tone={notReady || modelInvalid ? engineTone : undefined}
                      onKeyDown={event => {
                        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                          event.preventDefault()
                          setHarnessPane(null)
                          setModelSearch('')
                          setMenu('harness')
                        }
                      }}
                      aria-expanded={menu === 'harness'}
                      title={modelInvalid ? (resolved.modelInvalidReason ?? fullSummary) : notReady ? (harnessState.note || AVAILABILITY_LABEL[harnessState.state]) : fullSummary}
                      onClick={() => { setHarnessPane(null); setModelSearch(''); setMenu(menu === 'harness' ? null : 'harness') }}>
                <span className="hf-harness-seg" data-off={notReady || modelInvalid || undefined} data-checking={engineChecking || undefined}>
                  <i aria-hidden="true" />
                  <span className="hf-harness-mark" aria-hidden="true"
                        style={{ '--brand': harness.color, maskImage: `url(${harness.icon})`, WebkitMaskImage: `url(${harness.icon})` } as React.CSSProperties} />
                  {engineChecking ? <span className="hf-harness-checking">检测中…</span>
                    : notReady ? <span className="hf-harness-off">{AVAILABILITY_LABEL[harnessState.state]}</span>
                    : (
                      <span className="hf-harness-summary" title={fullSummary}>
                        <span className="hf-harness-engine-short">{harness.short} · </span>
                        <span className="hf-harness-model">{resolved.effectiveEffort ? resolved.modelLabel : compactSummary}</span>
                        {resolved.effectiveEffort && <span> · {formatEffortLabel(resolved.effectiveEffort)}</span>}
                      </span>
                    )}
                </span>
                <svg className="hf-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {harnessMorph.mounted && (
                <div ref={harnessPopRef} className="hf-harness-pop" role="dialog" aria-label="执行引擎"
                     data-pane={harnessPane || undefined} onKeyDown={navigateHarness}
                     inert={menu !== 'harness' || undefined}>
                  <div className="hf-hp-scroll">
                    <div className="hf-hp-track" data-pane={harnessPane !== null ? 'model' : 'list'}>
                      {/* 一级：引擎列表；二级：该引擎的模型（横向滑轨切换） */}
                      <div className="hf-hp-pane" inert={harnessPane !== null} data-active={harnessPane === null || undefined}>
                        <div className="hf-hp-head">
                          <b>执行引擎</b>
                          <span>
                            {probe.listState === 'loading' ? '正在探测…' : probe.stale ? '上次检测结果' : probe.listState !== 'ready' ? '暂时无法检测' : `${readyCount} 个已接入`}
                          </span>
                        </div>
                        <div className="hf-hp-list" role="listbox" aria-label="引擎">
                          {displayHarnesses.map((h) => {
                            const desc = matchHarness(probe.harnesses, h.id)
                            const targetId = desc?.id ?? h.id
                            const state = harnessStateOf(targetId)
                            const reason = describeHarnessReason(desc?.reasonCode, desc?.status, state.note)
                            const selected = !h.placeholderNote && isSameHarnessId(targetId, harnessId)
                            const statusSub = h.placeholderNote ? '暂未开放' : state.state === 'available'
                              ? (desc?.stale ? '目录过期' : AVAILABILITY_LABEL.available) + (desc?.version ? ` · ${desc.version}` : '')
                              : `${reason.badge ?? AVAILABILITY_LABEL[state.state]}${state.state === 'not_connected' ? '，仅展示' : ''}`
                            return (
                            <button key={targetId} type="button" className="hf-hp-item" role="option"
                                    aria-selected={selected}
                                    disabled={!!h.placeholderNote}
                                    tabIndex={selected ? 0 : -1}
                                    data-off={state.state !== 'available' || undefined}
                                    title={state.note ?? undefined}
                                    onClick={() => {
                                      if (!selected) {
                                        const target = modelsOfHarness(targetId)
                                        const models = target.state === 'ready' && state.state === 'available' ? target.models : []
                                        const nextModel = (models.find(m => m.default) ?? models[0])?.id ?? ''
                                        setHarnessId(targetId)
                                        if (nextModel) setModel(nextModel)
                                      }
                                      setModelSearch('')
                                      setCollapsedModel(null)
                                      setHarnessPane(targetId)
                                    }}>
                              <span className="hf-hp-logo" aria-hidden="true"
                                    style={{ '--brand': h.color, maskImage: `url(${h.icon})`, WebkitMaskImage: `url(${h.icon})` } as React.CSSProperties} />
                              <span className="hf-hp-txt">
                                <b>{h.name}</b>
                                <small>{statusSub}</small>
                              </span>
                              {selected && <span className="hf-hp-ck" aria-hidden="true">✓</span>}
                              {!h.placeholderNote && <svg className="hf-hp-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>}
                            </button>
                            )
                          })}
                        </div>
                      </div>
                      <div className="hf-hp-pane hf-hp-models" inert={harnessPane === null} data-active={harnessPane !== null || undefined}>
                        <div className="hf-hp-head">
                          <button type="button" className="hf-hp-back" onClick={() => { setHarnessPane(null); setModelSearch('') }}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>引擎
                          </button>
                          <b>{harness.name}</b>
                          <button
                            type="button"
                            className="hf-hp-back"
                            disabled={Boolean(probe.probingHarnesses?.[normalizeHarnessId(harnessId)]) || engineChecking}
                            onClick={refreshActiveEngine}
                            title={`重新检测 ${harness.name}`}
                          >
                            重测
                          </button>
                        </div>
                        {modelInvalid && (
                          <div className="hf-hp-empty" role="alert">
                            <span>已选模型 <b>{effectiveModel}</b> 不在当前目录中，请重新选择</span>
                          </div>
                        )}
                        {catalog.models.length > 5 && (
                          <div className="hf-hp-search">
                            <input
                              type="text"
                              value={modelSearch}
                              onChange={(e) => setModelSearch(e.target.value)}
                              placeholder="搜索模型名或 provider…"
                              aria-label={`搜索 ${harness.name} 模型`}
                            />
                          </div>
                        )}
                        {catalog.models.length > 0 && catalog.state === 'failed' && !probe.stale && (
                          <div className="hf-hp-empty">
                            <span role="status">更新失败，显示上次的模型</span>
                            <Button type="button" size="sm" variant="outline" disabled={engineChecking} onClick={refreshActiveEngine}>重试</Button>
                          </div>
                        )}
                        {!catalog.models.length && (
                          <div className="hf-hp-empty">
                            <span role="status">{engineChecking ? '正在检测引擎…' : notReady ? (harnessState.note || AVAILABILITY_LABEL[harnessState.state])
                              : readingModels ? '正在读取模型目录…' : catalog.state === 'failed' ? '暂时读不到模型目录'
                              : catalog.source === 'none' ? '引擎没有提供可选模型' : '暂未获取到模型目录'}</span>
                            <Button type="button" size="sm" variant="outline" disabled={engineChecking || readingModels} onClick={refreshActiveEngine}>
                              <UiIcon icon={SemIcons.refresh} size="xs" />重新检测
                            </Button>
                          </div>
                        )}
                        <div className="hf-hp-list" role="listbox" aria-label="模型">
                          {filteredModels.map((m) => {
                            const selected = m.id === effectiveModel && !modelInvalid
                            const openDrawer = expandedModel === m.id && selected
                            return (
                            <div key={m.id} className="hf-hp-modelwrap" data-open={openDrawer || undefined}>
                              <button type="button" className="hf-hp-item hf-hp-model" role="option"
                                      aria-selected={selected} aria-expanded={openDrawer}
                                      disabled={notReady || catalog.state !== 'ready'}
                                      title={m.label !== m.id ? `${m.label} (${m.id})` : m.label}
                                      tabIndex={selected || (!effectiveModel && m === filteredModels[0]) ? 0 : -1}
                                      onClick={() => {
                                        setCollapsedModel(openDrawer ? m.id : null)
                                        setModel(m.id)
                                      }}>
                                <span className="hf-hp-radio" aria-hidden="true" />
                                <span className="hf-hp-txt">
                                  <b>{m.label}</b>
                                  {m.id !== m.label && <small>{m.id}</small>}
                                </span>
                                <span className="hf-hp-ck" aria-hidden="true">✓</span>
                                {selected && hasEffortDrawer && (
                                  <svg className="hf-hp-go hf-hp-go-down" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                                )}
                              </button>
                              {/* 选中模型下方展开真实思考强度抽屉：不展示未接线的假强度或上下文偏好 */}
                              {openDrawer && (
                                <div className="hf-hp-drawer">
                                  {resolved.isAcp && resolved.optionState === 'loading' ? (
                                    <div className="hf-hp-row">
                                      <span className="hf-hp-label">思考强度</span>
                                      <span className="hf-hp-label">正在读取可用强度…</span>
                                    </div>
                                  ) : resolved.isAcp && resolved.optionState === 'failed' ? (
                                    <div className="hf-hp-row">
                                      <span className="hf-hp-label">{resolved.optionError || '读取强度失败'}</span>
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="outline"
                                        onClick={() => void probe.ensureModelOptions(harnessId, m.id, { force: true })}
                                      >
                                        重试
                                      </Button>
                                    </div>
                                  ) : effortOptions.length > 0 ? (
                                    <div className="hf-hp-row">
                                      <span className="hf-hp-label">思考强度</span>
                                      <div className="hf-hp-seg" role="radiogroup" aria-label="思考强度">
                                        {effortOptions.map(({ value, label }) => {
                                          const checked = (resolved.effectiveEffort ?? (hasDefaultEffort ? 'default' : '')) === value
                                          return (
                                            <button key={value || '__default__'} type="button" role="radio" aria-checked={checked}
                                                    tabIndex={checked ? 0 : -1}
                                                    className={checked ? 'on' : undefined}
                                                    onClick={() => setReasoningEffort(value)}>{label}</button>
                                          )
                                        })}
                                      </div>
                                    </div>
                                  ) : null}
                                </div>
                              )}
                            </div>
                            )
                          })}
                          {catalog.models.length > 0 && filteredModels.length === 0 && (
                            <div className="hf-hp-empty"><span>没有匹配的模型</span></div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <button className="hf-send" type="button"
                    disabled={starting || queuedSend || notReady || modelInvalid || (!draft.trim() && !attachments.length)}
                    data-ready={!sendDisabled || undefined}
                    data-busy={busySending || undefined}
                    title={starting ? '正在准备…' : queuedSend ? '正在检查引擎…' : modelInvalid ? (resolved.modelInvalidReason ?? '请重新选择模型') : notReady ? `${harness.name} ${AVAILABILITY_LABEL[harnessState.state]}` : '开始制作：发送需求'}
                    onClick={() => void send()} aria-label={starting ? '正在准备' : queuedSend ? '正在检查引擎' : '开始制作'}>
              {busySending ? (
                <svg className="hf-send-spin" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="8" strokeOpacity=".25" />
                  <path d="M12 4a8 8 0 0 1 8 8" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
              )}
            </button>
          </div>
        </div>
      </div>
      {(!notReady || hasInput) && (
        <div className="hf-starters" data-hidden={hasInput || busySending || undefined} aria-hidden={hasInput || busySending || undefined}>
          {HOME_STARTERS.map((s) => (
            <button key={s.label} type="button" className="hf-starter"
                    data-preview={previewText === s.prompt || undefined}
                    aria-description={s.prompt}
                    onPointerEnter={(event) => { if (event.pointerType === 'mouse') setPreview(s.prompt) }}
                    onPointerLeave={() => setPreview('')}
                    onFocus={() => setPreview(s.prompt)}
                    onBlur={() => setPreview('')}
                    tabIndex={hasInput ? -1 : undefined}
                    onClick={() => {
                      setPreview('')
                      setDraft(s.prompt)
                      requestAnimationFrame(() => {
                        const el = taRef.current
                        if (el) { el.focus(); el.setSelectionRange(s.prompt.length, s.prompt.length) }
                      })
                    }}>
              {s.label}
            </button>
          ))}
        </div>
      )}
      {queuedSend && !starting && <div className="hf-entry-status hf-entry-queued">
        <span role="status">正在检查引擎…检查完成后自动发送</span>
        <Button type="button" variant="ghost" size="sm" onClick={cancelQueuedSend} aria-label="取消自动发送" title="取消自动发送 (Esc)">取消</Button>
      </div>}
      {starting && <p className="hf-entry-status" role="status">正在准备项目与会话…</p>}
      {startError && !notReady && !probe.stale && (
        <p className="fm-hint hf-entry-error" data-tone="error" role="alert">
          <UiIcon icon={SemIcons[NOTICE_ICONS.error]} size="sm" />
          <span>{startError}</span>
        </p>
      )}
      {modelInvalid ? (
        <p className="fm-hint hf-entry-blocked" data-tone="warn" role="status">
          <UiIcon icon={SemIcons[NOTICE_ICONS.warn]} size="sm" />
          <span>{resolved.modelInvalidReason ?? `已选模型 ${effectiveModel} 已失效`}{hasInput ? '，草稿已保留' : ''}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => { setHarnessPane(harnessId); setMenu('harness') }}>
            重新选择
          </Button>
        </p>
      ) : notReady || probe.stale ? (
        <p className="fm-hint hf-entry-blocked" data-tone={engineTone} role="status">
          <UiIcon icon={SemIcons[NOTICE_ICONS[engineTone]]} size="sm" />
          <span>{probe.access === 'demo' ? '当前仅供演示，无法发送真实任务' : probe.stale ? '检测失败，仍显示上次结果' : probe.timedOut ? '引擎检测超时' : harnessState.state === 'unknown'
            ? '暂时无法检测本机引擎' : harness.name + ' ' + AVAILABILITY_LABEL[harnessState.state]}{hasInput ? '，草稿已保留' : ''}</span>
          {harness.placeholderNote ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => { setHarnessPane(null); setMenu('harness') }}>选择其他引擎</Button>
          ) : (
            <Button type="button" size="sm" variant="ghost" onClick={refreshEngines} aria-label="重新检测执行引擎">
              <UiIcon icon={SemIcons.refresh} size="xs" />重新检测
            </Button>
          )}
        </p>
      ) : !busySending && !startError && (
        <div className="hf-sample-hint" data-empty={!hasInput || undefined}>
          {sendKey === 'mod-enter' ? (
            <>
              <kbd>{isMac ? '⌘' : 'Ctrl'}</kbd><kbd>Enter</kbd><span>发送</span>
              <span className="hf-hint-dot" aria-hidden="true">·</span>
              <kbd>Enter</kbd><span>换行</span>
            </>
          ) : (
            <>
              <kbd>Enter</kbd><span>发送</span>
              <span className="hf-hint-dot" aria-hidden="true">·</span>
              <kbd>Shift</kbd><kbd>Enter</kbd><span>换行</span>
            </>
          )}
          <span className="hf-hint-dot" aria-hidden="true">·</span>
          <kbd>Tab</kbd><span>采纳示例</span>
          <span className="hf-hint-dot" aria-hidden="true">·</span>
          <span className="hf-hint-drop">支持拖放或粘贴素材</span>
        </div>
      )}
    </div>
  )
}
