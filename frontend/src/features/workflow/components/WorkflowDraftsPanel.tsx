import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { navigateTabs } from './tabNavigation'
import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useEffect, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { studioHttpApi } from '@/api'
import { ApiError } from '@/api/errors'
import type {
  ProjectDraftName,
  WorkflowContextState,
  WorkflowDraft,
} from '@/api/workflowContext'
import type { WorkflowLegacyDrafts } from '@/features/workflow/model/workflowTemplates'

export type DraftErrorKind =
  | 'workflow_not_initialized'
  | 'project_busy'
  | 'draft_conflict'
  | 'draft_unsafe'
  | 'generic'

export interface ClassifiedDraftError {
  kind: DraftErrorKind
  code: string | null
  httpStatus: number | null
  message: string
}

interface DraftLoadError {
  kind: DraftErrorKind
  tone: 'info' | 'warn' | 'error'
  title: string
  body: string
}

interface DraftSlotState {
  summary: WorkflowDraft | null
  detail: WorkflowDraft | null
  draftText: string
  loading: boolean
  loadFailed: boolean
  saving: boolean
  error: string
  errorKind: DraftErrorKind | null
  errorTone: 'info' | 'warn' | 'error'
}

// oxlint-disable-next-line react/only-export-components
export const DRAFT_NAMES: readonly ProjectDraftName[] = ['lookdev-brief', 'film-plan', 'decisions']

// oxlint-disable-next-line react/only-export-components
export const DRAFT_META: Record<ProjectDraftName, { title: string; filename: string; legacyKey?: keyof WorkflowLegacyDrafts; placeholder: string }> = {
  'lookdev-brief': {
    title: '视觉构想',
    filename: 'lookdev-brief.md',
    legacyKey: 'lookdev',
    placeholder: '视觉基调、材质、色彩、光线、动势…',
  },
  'film-plan': {
    title: '导演处理',
    filename: 'film-plan.md',
    legacyKey: 'filmplan',
    placeholder: '叙事推进、镜头节奏、视听策略…',
  },
  decisions: {
    title: '关键决定',
    filename: 'decisions.md',
    placeholder: '已确认的风格、结构、口播、画面或修订决定…',
  },
}

const INITIAL_SLOT: DraftSlotState = {
  summary: null,
  detail: null,
  draftText: '',
  loading: true,
  loadFailed: false,
  saving: false,
  error: '',
  errorKind: null,
  errorTone: 'error',
}

// oxlint-disable-next-line react/only-export-components
export function classifyDraftError(err: unknown): ClassifiedDraftError {
  let code: string | null = null
  let httpStatus: number | null = null
  if (err instanceof ApiError) {
    const raw = err.details?.rawCode
    code = typeof raw === 'string' && raw !== '' ? raw : err.code
    httpStatus = err.httpStatus
  } else if (err && typeof err === 'object') {
    const rec = err as {
      details?: { rawCode?: unknown } | null
      code?: unknown
      httpStatus?: unknown
      status?: unknown
    }
    const raw = rec.details?.rawCode
    if (typeof raw === 'string' && raw !== '') code = raw
    else if (typeof rec.code === 'string' && rec.code !== '') code = rec.code
    if (typeof rec.httpStatus === 'number') httpStatus = rec.httpStatus
    else if (typeof rec.status === 'number') httpStatus = rec.status
  }
  const message = errorMessage(err, '')
  let kind: DraftErrorKind = 'generic'
  if (code === 'workflow_not_initialized') kind = 'workflow_not_initialized'
  else if (code === 'project_busy') kind = 'project_busy'
  else if (code === 'draft_conflict') kind = 'draft_conflict'
  else if (code === 'draft_unsafe') kind = 'draft_unsafe'
  return { kind, code, httpStatus, message }
}

interface WorkflowDraftsProps {
  open: boolean
  onClose: () => void
  projectId: string | null
  legacyDrafts?: WorkflowLegacyDrafts
  onClearLegacyDraft: (key: keyof WorkflowLegacyDrafts) => void
}

export function WorkflowDraftsPanel(props: WorkflowDraftsProps) {
  if (!props.open) return null
  return <ProjectDrafts key={props.projectId} {...props} />
}

function ProjectDrafts({ onClose, projectId, legacyDrafts, onClearLegacyDraft }: WorkflowDraftsProps) {
  const [active, setActive] = useState<ProjectDraftName>(() =>
    !legacyDrafts?.lookdev?.trim() && legacyDrafts?.filmplan?.trim() ? 'film-plan' : 'lookdev-brief',
  )
  const tabsRef = useSlidingIndicator({ activeKey: active })
  const [slots, setSlots] = useState<Record<ProjectDraftName, DraftSlotState>>({
    'lookdev-brief': { ...INITIAL_SLOT },
    'film-plan': { ...INITIAL_SLOT },
    decisions: { ...INITIAL_SLOT },
  })
  const [ctxState, setCtxState] = useState<WorkflowContextState | null>(null)
  const [loadError, setLoadError] = useState<DraftLoadError | null>(null)
  const [notice, setNotice] = useState('')

  const [request, setRequest] = useState<{ preserveEdits: boolean; target?: ProjectDraftName }>({ preserveEdits: false })
  const panel = useRef<HTMLDivElement>(null)
  const refreshAll = useCallback((preserveEdits = false, target?: ProjectDraftName) => {
    setNotice('')
    setLoadError(null)
    setSlots(prev => ({
      'lookdev-brief': { ...prev['lookdev-brief'], loading: true, error: '', errorKind: null },
      'film-plan': { ...prev['film-plan'], loading: true, error: '', errorKind: null },
      decisions: { ...prev.decisions, loading: true, error: '', errorKind: null },
    }))
    setRequest({ preserveEdits, target })
  }, [])

  useEffect(() => {
    const origin = document.querySelector<HTMLButtonElement>('.wfe-more-trigger')
    const frame = requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[aria-label="关闭工作稿面板"]')?.focus())
    return () => { cancelAnimationFrame(frame); if (origin?.isConnected) origin.focus() }
  }, [])

  useEffect(() => {
    if (!projectId) return
    const { preserveEdits, target } = request
    let alive = true
    const load = async () => {
      const api = studioHttpApi().workflowContext
      const [stateRes, summariesRes, lookdevRes, filmPlanRes, decisionsRes] = await Promise.allSettled([
        api.state(projectId),
        api.listDrafts(projectId),
        api.getDraft(projectId, 'lookdev-brief'),
        api.getDraft(projectId, 'film-plan'),
        api.getDraft(projectId, 'decisions'),
      ])
      if (!alive) return

      setCtxState(stateRes.status === 'fulfilled' ? stateRes.value : null)
      const byName = new Map(
        summariesRes.status === 'fulfilled'
          ? summariesRes.value.map((s) => [s.name, s])
          : [],
      )
      const draftResults: Record<ProjectDraftName, PromiseSettledResult<WorkflowDraft>> = {
        'lookdev-brief': lookdevRes,
        'film-plan': filmPlanRes,
        decisions: decisionsRes,
      }

      const rejectedErrors: ClassifiedDraftError[] = []
      if (summariesRes.status === 'rejected') rejectedErrors.push(classifyDraftError(summariesRes.reason))
      for (const name of DRAFT_NAMES) {
        const res = draftResults[name]
        if (res.status === 'rejected') rejectedErrors.push(classifyDraftError(res.reason))
      }

      const uninitializedErr = rejectedErrors.find((e) => e.kind === 'workflow_not_initialized')
      const unsafeErr = rejectedErrors.find((e) => e.kind === 'draft_unsafe')
      const allDraftsRejected = DRAFT_NAMES.every((name) => draftResults[name].status === 'rejected')

      let nextLoadError: DraftLoadError | null = null
      if (uninitializedErr) {
        nextLoadError = {
          kind: 'workflow_not_initialized',
          tone: 'info',
          title: '项目尚未初始化原始需求',
          body: uninitializedErr.message || '首次制作时会自动写入原始需求并建立工作稿，初始化后即可在此查看和编辑。',
        }
      } else if (unsafeErr) {
        nextLoadError = {
          kind: 'draft_unsafe',
          tone: 'warn',
          title: '工作稿存在安全风险',
          body: unsafeErr.message || '工作稿是符号链接，已拒绝读写，请在项目目录里改成普通文件后重新读取。',
        }
      } else if (allDraftsRejected && rejectedErrors.length > 0) {
        nextLoadError = {
          kind: rejectedErrors[0].kind,
          tone: 'error',
          title: '工作稿读取失败',
          body: rejectedErrors[0].message || '请检查本机服务后重试。',
        }
      }
      setLoadError(nextLoadError)

      setSlots((prev) => {
        const next = { ...prev }
        for (const name of DRAFT_NAMES) {
          const res = draftResults[name]
          if (res.status === 'fulfilled') {
            const hasLocalEdit = prev[name].draftText !== (prev[name].detail?.content ?? '')
            const keepDraft = target
              ? (name === target ? preserveEdits && hasLocalEdit : hasLocalEdit)
              : preserveEdits
            next[name] = {
              summary: byName.get(name) ?? res.value,
              detail: res.value,
              draftText: keepDraft ? prev[name].draftText : (res.value.content ?? ''),
              loading: false,
              loadFailed: false,
              saving: false,
              error: '',
              errorKind: null,
              errorTone: 'error',
            }
          } else {
            const classified = classifyDraftError(res.reason)
            const coveredByBanner = nextLoadError !== null && (nextLoadError.kind === classified.kind || allDraftsRejected)
            next[name] = {
              ...prev[name],
              summary: byName.get(name) ?? prev[name].summary,
              loading: false,
              loadFailed: true,
              saving: false,
              error: coveredByBanner ? '' : (classified.message || `读取 ${DRAFT_META[name].filename} 失败`),
              errorKind: coveredByBanner ? null : classified.kind,
              errorTone: classified.kind === 'draft_unsafe' ? 'warn' : classified.kind === 'workflow_not_initialized' ? 'info' : 'error',
            }
          }
        }
        return next
      })
    }
    void load()
    return () => { alive = false }
  }, [projectId, request])

  const [confirmClose, setConfirmClose] = useState(false)
  const savingAny = Object.values(slots).some(item => item.saving)
  const dirtyAny = Object.values(slots).some(item => item.draftText !== (item.detail?.content ?? ''))
  const requestClose = () => {
    if (savingAny) return
    if (dirtyAny) setConfirmClose(true)
    else onClose()
  }
  const meta = DRAFT_META[active]
  const slot = slots[active]
  const serverContent = slot.detail?.content ?? ''
  const isDirty = slot.draftText !== serverContent
  const currentDraft = slot.detail ?? slot.summary
  const isTemplateOrMissing = currentDraft
    ? (!currentDraft.exists || currentDraft.template === true)
    : false
  const legacyKey = meta.legacyKey
  const legacyText = legacyKey ? (legacyDrafts?.[legacyKey]?.trim() ?? '') : ''
  const slotBlocked = slot.loading || slot.saving || slot.loadFailed || loadError?.kind === 'workflow_not_initialized'

  const saveContent = async (name: ProjectDraftName, content: string, clearLegacyKey?: keyof WorkflowLegacyDrafts) => {
    if (!projectId) return
    const target = slots[name]
    setNotice('')
    setSlots((prev) => ({
      ...prev,
      [name]: { ...prev[name], saving: true, error: '', errorKind: null },
    }))
    try {
      const saved = await studioHttpApi().workflowContext.saveDraft(projectId, name, {
        content,
        baseSha256: target.detail?.sha256 ?? target.summary?.sha256 ?? null,
      })
      const summaries = await studioHttpApi().workflowContext.listDrafts(projectId).catch(() => [])
      const nextSummary = summaries.find((s) => s.name === name) ?? saved
      setSlots((prev) => ({
        ...prev,
        [name]: {
          ...prev[name],
          summary: nextSummary,
          detail: saved,
          draftText: saved.content ?? content,
          loadFailed: false,
          saving: false,
          error: '',
          errorKind: null,
          errorTone: 'error',
        },
      }))
      if (clearLegacyKey) onClearLegacyDraft(clearLegacyKey)
      setNotice(`已保存 ${DRAFT_META[name].filename}`)
    } catch (err) {
      const classified = classifyDraftError(err)
      let errorTone: 'info' | 'warn' | 'error' = 'error'
      let errorText = classified.message || '保存工作稿失败'
      if (classified.kind === 'draft_conflict') {
        errorTone = 'warn'
        errorText = `保存冲突（409）：${classified.message || '工作稿已被外部修改，请先刷新或更新校验值后再决定是否覆盖。'}`
      } else if (classified.kind === 'project_busy') {
        errorTone = 'warn'
        errorText = classified.message || '项目正在制作中，请等当前制作结束后重试保存。'
      } else if (classified.kind === 'draft_unsafe') {
        errorTone = 'error'
        errorText = classified.message || '工作稿是符号链接，已拒绝写入，请在项目目录里替换为普通文件后再重试。'
      } else if (classified.kind === 'workflow_not_initialized') {
        errorTone = 'info'
        errorText = classified.message || '项目尚未初始化原始需求，请先开始制作后再保存工作稿。'
      }
      setSlots((prev) => ({
        ...prev,
        [name]: {
          ...prev[name],
          saving: false,
          errorKind: classified.kind,
          errorTone,
          error: errorText,
        },
      }))
    }
  }

  return (
    <div
      className="wfe-drafts-overlay"
      ref={panel}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="项目工作稿"
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape') {
          event.stopPropagation()
          if (confirmClose) setConfirmClose(false)
          else requestClose()
        }
        if (event.key === 'Tab') {
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:enabled:not([tabindex="-1"]), textarea:enabled, summary'))
          const index = buttons.indexOf(document.activeElement as HTMLElement)
          if (index < 0 || (event.shiftKey ? index === 0 : index === buttons.length - 1)) {
            event.preventDefault()
            buttons.at(event.shiftKey ? -1 : 0)?.focus()
          }
        }
      }}
    >
      <div className="wfe-drafts-panel">
        <header className="wfe-drafts-head">
          <div>
            <b>项目工作稿</b>
            <span>制作时会读取已保存的工作稿。</span>
          </div>
          <div className="wfe-drafts-head-actions">
            {projectId && (
              <button type="button" className="wfe-btn sm" disabled={slot.loading || savingAny || dirtyAny} onClick={() => refreshAll(false)}>
                刷新
              </button>
            )}
            <button type="button" className="wfe-iconbtn" aria-label="关闭工作稿面板" disabled={savingAny} onClick={requestClose}>
              <UiIcon icon={SemIcons.close} size="md" />
            </button>
          </div>
        </header>

        <div className="wfe-drafts-body">
          {confirmClose && dirtyAny && <NoticeBanner tone="warn" title="工作稿还有未保存的修改"
            action={{ label: '继续编辑', onClick: () => setConfirmClose(false) }}
            secondary={{ label: '放弃修改并关闭', onClick: onClose, disabled: savingAny }} />}
          {ctxState?.originalIntegrity === 'suspect' && (
            <NoticeBanner tone="warn" title="原始需求（prompt.original.md）完整性存疑"
              body={ctxState.originalIntegrityReasons?.length ? ctxState.originalIntegrityReasons.join('；') : '检测到原文存在重复段落或混入了工作稿模板标题。系统只做报告，不会自动改写原文。'} />
          )}

          {!projectId ? (
            <div className="wfe-drafts-empty">
              <p>当前工作流尚未关联项目。请先在顶部工具栏关联一个项目，再查看和保存 `lookdev-brief.md`、`film-plan.md` 与 `decisions.md`。</p>
              {(legacyDrafts?.lookdev?.trim() || legacyDrafts?.filmplan?.trim()) && (
                <div className="wfe-drafts-legacy-readonly">
                  <b>迁移保留的旧工作稿内容</b>
                  {legacyDrafts.lookdev?.trim() && (
                    <div><span>视觉构想（lookdev）：</span><pre>{legacyDrafts.lookdev}</pre></div>
                  )}
                  {legacyDrafts.filmplan?.trim() && (
                    <div><span>导演处理（filmplan）：</span><pre>{legacyDrafts.filmplan}</pre></div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <>
              <div ref={tabsRef} className="wfe-drafts-tabs fm-slide fm-slide-track" role="tablist" onKeyDown={navigateTabs} aria-label="工作稿文件">
                <span className="fm-slide-thumb" aria-hidden="true" />
                {DRAFT_NAMES.map((name) => {
                  const m = DRAFT_META[name]
                  const hasLeg = Boolean(m.legacyKey && legacyDrafts?.[m.legacyKey]?.trim())
                  const sum = slots[name].summary
                  return (
                    <button
                      key={name}
                      type="button"
                      role="tab"
                      aria-selected={active === name}
                      tabIndex={active === name ? 0 : -1}
                      data-on={active === name ? '' : undefined}
                      onClick={() => { setActive(name); setNotice('') }}
                    >
                      <span>{m.title}</span>
                      <small>{m.filename}</small>
                      {sum && (
                        <em className="wfe-drafts-badge">
                          {!sum.exists ? '未建' : sum.template === true ? '模板' : sum.template === null ? '已存' : '已写'}
                        </em>
                      )}
                      {hasLeg && <em className="wfe-drafts-badge is-warn">待迁移</em>}
                    </button>
                  )
                })}
              </div>

              {loadError && <NoticeBanner tone={loadError.tone} title={loadError.title} body={loadError.body}
                action={{ label: '重新读取', disabled: savingAny, onClick: () => refreshAll(dirtyAny) }} />}
              {notice && <NoticeBanner tone="info" title={notice} />}

              {legacyText && legacyKey && (
                <div className="wfe-drafts-legacy-banner">
                  <div className="wfe-drafts-legacy-banner-head">
                    <b>旧工作流保留的「{meta.title}」内容尚未写入 {meta.filename}</b>
                    <div className="wfe-drafts-legacy-actions">
                      {isTemplateOrMissing ? (
                        <button
                          type="button"
                          className="wfe-btn sm is-primary"
                          disabled={slotBlocked}
                          onClick={() => void saveContent(active, legacyText, legacyKey)}
                        >
                          一键写入
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="wfe-btn sm is-primary"
                          disabled={slotBlocked}
                          onClick={() => {
                            const merged = serverContent.trimEnd()
                              ? `${serverContent.trimEnd()}\n\n${legacyText}`
                              : legacyText
                            void saveContent(active, merged, legacyKey)
                          }}
                        >
                          追加到文件末尾
                        </button>
                      )}
                      <button
                        type="button"
                        className="wfe-btn sm"
                        disabled={slot.saving}
                        onClick={() => {
                          onClearLegacyDraft(legacyKey)
                          setNotice(`已放弃旧版「${meta.title}」草稿`)
                        }}
                      >
                        放弃
                      </button>
                    </div>
                  </div>

                  {isTemplateOrMissing ? (
                    <pre className="wfe-drafts-legacy-preview">{legacyText}</pre>
                  ) : (
                    <div className="wfe-drafts-compare">
                      <div className="wfe-drafts-compare-col">
                        <span>项目当前文件（{meta.filename}）</span>
                        <pre>{serverContent || '（空）'}</pre>
                      </div>
                      <div className="wfe-drafts-compare-col">
                        <span>旧画布保留内容（待处理）</span>
                        <pre>{legacyText}</pre>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {slot.error && (
                <NoticeBanner tone={slot.errorTone} title={slot.error}
                  secondary={slot.errorKind === 'draft_conflict' ? { label: '放弃当前修改并拉取最新版本', onClick: () => void refreshAll(false, active) } : undefined}
                  action={slot.errorKind === 'draft_conflict' ? { label: '仅更新 sha256（保留输入以便覆盖）', onClick: () => void refreshAll(true, active) } : undefined} />
              )}

              <div className="wfe-drafts-editor">
                <div className="wfe-drafts-meta">
                  <span>状态：{slot.loading ? '正在读取…' : slot.loadFailed ? '无法确认' : !currentDraft?.exists ? '尚未创建' : currentDraft.template === true ? '模板原样' : currentDraft.template === null ? '已有文件（未比对模板）' : '已有内容'}</span>
                  {slot.detail?.sha256 && <details className="wfe-drafts-hash"><summary>文件校验值</summary><code>{slot.detail.sha256}</code></details>}
                  {(slot.detail?.updatedAt ?? slot.summary?.updatedAt) && <span>更新于 {new Date((slot.detail?.updatedAt ?? slot.summary?.updatedAt)!).toLocaleString('zh-CN')}</span>}
                </div>
                <textarea
                  aria-label={meta.title}
                  rows={12}
                  disabled={slotBlocked}
                  value={slot.draftText}
                  onChange={(e) => {
                    const val = e.target.value
                    setSlots((prev) => ({ ...prev, [active]: { ...prev[active], draftText: val } }))
                  }}
                  placeholder={meta.placeholder}
                />
              </div>
            </>
          )}
        </div>

        {projectId && (
          <footer className="wfe-drafts-foot">
            <span className="wfe-hint">{slot.loading ? '正在读取…' : isDirty ? '有未保存更改' : slot.loadFailed ? '工作稿未同步' : '已与项目文件同步'}</span>
            <button
              type="button"
              className="wfe-btn is-primary"
              disabled={slotBlocked || !isDirty}
              onClick={() => void saveContent(active, slot.draftText)}
            >
              {slot.saving ? '保存中…' : `保存 ${meta.filename}`}
            </button>
          </footer>
        )}
      </div>
    </div>
  )
}
