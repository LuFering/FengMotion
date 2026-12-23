import { navigateTabs } from './tabNavigation'
import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useEffect, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { studioHttpApi } from '@/api'
import { ApiError } from '@/api/errors'
import type {
  WorkflowContextState,
  WorkflowDraft,
  WorkflowDraftName,
} from '@/api/workflowContext'
import type { WorkflowLegacyDrafts } from '@/features/workflow/model/workflowTemplates'

interface DraftSlotState {
  summary: WorkflowDraft | null
  detail: WorkflowDraft | null
  draftText: string
  loading: boolean
  saving: boolean
  error: string
  conflict: boolean
}

const DRAFT_META: Record<WorkflowDraftName, { title: string; filename: string; legacyKey: keyof WorkflowLegacyDrafts; placeholder: string }> = {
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
}

const INITIAL_SLOT: DraftSlotState = {
  summary: null,
  detail: null,
  draftText: '',
  loading: true,
  saving: false,
  error: '',
  conflict: false,
}

function isConflictError(err: unknown): boolean {
  if (err instanceof ApiError) return err.httpStatus === 409 || err.code === 'conflict'
  if (err && typeof err === 'object') {
    const rec = err as { httpStatus?: unknown; status?: unknown; code?: unknown }
    return rec.httpStatus === 409 || rec.status === 409 || rec.code === 'conflict'
  }
  return false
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
  const [active, setActive] = useState<WorkflowDraftName>(() =>
    !legacyDrafts?.lookdev?.trim() && legacyDrafts?.filmplan?.trim() ? 'film-plan' : 'lookdev-brief',
  )
  const [slots, setSlots] = useState<Record<WorkflowDraftName, DraftSlotState>>({
    'lookdev-brief': { ...INITIAL_SLOT },
    'film-plan': { ...INITIAL_SLOT },
  })
  const [ctxState, setCtxState] = useState<WorkflowContextState | null>(null)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')

  const [request, setRequest] = useState({ preserveEdits: false })
  const panel = useRef<HTMLDivElement>(null)
  const refreshAll = useCallback((preserveEdits = false) => {
    setNotice('')
    setLoadError('')
    setSlots(prev => ({
      'lookdev-brief': { ...prev['lookdev-brief'], loading: true, error: '' },
      'film-plan': { ...prev['film-plan'], loading: true, error: '' },
    }))
    setRequest({ preserveEdits })
  }, [])

  useEffect(() => {
    const origin = document.querySelector<HTMLButtonElement>('.wfe-more-trigger')
    const frame = requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[aria-label="关闭工作稿面板"]')?.focus())
    return () => { cancelAnimationFrame(frame); if (origin?.isConnected) origin.focus() }
  }, [])

  useEffect(() => {
    if (!projectId) return
    const { preserveEdits } = request
    let alive = true
    const load = async () => {
      try {
        const api = studioHttpApi().workflowContext
        const [summaries, state, lookdev, filmPlan] = await Promise.all([
          api.listDrafts(projectId),
          api.state(projectId).catch(() => null),
          api.getDraft(projectId, 'lookdev-brief'),
          api.getDraft(projectId, 'film-plan'),
        ])
        if (!alive) return
        setCtxState(state)
        const byName = new Map(summaries.map((s) => [s.name, s]))
        setSlots((prev) => ({
          'lookdev-brief': {
            summary: byName.get('lookdev-brief') ?? null,
            detail: lookdev,
            draftText: preserveEdits ? prev['lookdev-brief'].draftText : (lookdev.content ?? ''),
            loading: false,
            saving: false,
            error: '',
            conflict: false,
          },
          'film-plan': {
            summary: byName.get('film-plan') ?? null,
            detail: filmPlan,
            draftText: preserveEdits ? prev['film-plan'].draftText : (filmPlan.content ?? ''),
            loading: false,
            saving: false,
            error: '',
            conflict: false,
          },
        }))
      } catch (err) {
        if (!alive) return
        setLoadError(errorMessage(err, '请检查本机服务后重试。'))
        setSlots((prev) => ({
          'lookdev-brief': { ...prev['lookdev-brief'], loading: false },
          'film-plan': { ...prev['film-plan'], loading: false },
        }))
      }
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
  const legacyText = legacyDrafts?.[meta.legacyKey]?.trim() ?? ''

  const saveContent = async (name: WorkflowDraftName, content: string, clearLegacyKey?: keyof WorkflowLegacyDrafts) => {
    if (!projectId) return
    const target = slots[name]
    setNotice('')
    setSlots((prev) => ({
      ...prev,
      [name]: { ...prev[name], saving: true, error: '', conflict: false },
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
          saving: false,
          error: '',
          conflict: false,
        },
      }))
      if (clearLegacyKey) onClearLegacyDraft(clearLegacyKey)
      setNotice(`已保存 ${DRAFT_META[name].filename}`)
    } catch (err) {
      const conflict = isConflictError(err)
      const msg = errorMessage(err, '保存工作稿失败')
      setSlots((prev) => ({
        ...prev,
        [name]: {
          ...prev[name],
          saving: false,
          conflict,
          error: conflict
            ? `保存冲突（409）：${msg || '文件已被外部修改或当前有制作任务正在运行，请刷新后再合并。'}`
            : msg,
        },
      }))
    }
  }

  return (
    <div className="wfe-drafts-overlay" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="项目工作稿"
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
      }}>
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

        {confirmClose && dirtyAny && <NoticeBanner tone="warn" title="工作稿还有未保存的修改"
          action={{ label: '继续编辑', onClick: () => setConfirmClose(false) }}
          secondary={{ label: '放弃修改并关闭', onClick: onClose, disabled: savingAny }} />}
        {ctxState?.originalIntegrity === 'suspect' && (
          <NoticeBanner tone="warn" title="原始需求（prompt.original.md）完整性存疑"
            body={ctxState.originalIntegrityReasons?.length ? ctxState.originalIntegrityReasons.join('；') : '检测到原文存在重复段落或混入了工作稿模板标题。系统只做报告，不会自动改写原文。'} />
        )}

        {!projectId ? (
          <div className="wfe-drafts-empty">
            <p>当前工作流尚未关联项目。请先在顶部工具栏关联一个项目，再查看和保存 `lookdev-brief.md` 与 `film-plan.md`。</p>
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
            <div className="wfe-drafts-tabs" role="tablist" onKeyDown={navigateTabs} aria-label="工作稿文件">
              {(['lookdev-brief', 'film-plan'] as WorkflowDraftName[]).map((name) => {
                const m = DRAFT_META[name]
                const hasLeg = Boolean(legacyDrafts?.[m.legacyKey]?.trim())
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

            {loadError && <NoticeBanner tone="error" title="工作稿读取失败" body={loadError}
              action={{ label: '重新读取', disabled: savingAny, onClick: () => refreshAll(dirtyAny) }} />}
            {notice && <NoticeBanner tone="info" title={notice} />}

            {legacyText && (
              <div className="wfe-drafts-legacy-banner">
                <div className="wfe-drafts-legacy-banner-head">
                  <b>旧工作流保留的「{meta.title}」内容尚未写入 {meta.filename}</b>
                  <div className="wfe-drafts-legacy-actions">
                    {isTemplateOrMissing ? (
                      <button
                        type="button"
                        className="wfe-btn sm is-primary"
                        disabled={slot.loading || slot.saving || !!loadError}
                        onClick={() => void saveContent(active, legacyText, meta.legacyKey)}
                      >
                        一键写入
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="wfe-btn sm is-primary"
                        disabled={slot.loading || slot.saving || !!loadError}
                        onClick={() => {
                          const merged = serverContent.trimEnd()
                            ? `${serverContent.trimEnd()}\n\n${legacyText}`
                            : legacyText
                          void saveContent(active, merged, meta.legacyKey)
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
                        onClearLegacyDraft(meta.legacyKey)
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
              <NoticeBanner tone={slot.conflict ? 'warn' : 'error'} title={slot.error}
                secondary={slot.conflict ? { label: '放弃当前修改并拉取最新版本', onClick: () => void refreshAll(false) } : undefined}
                action={slot.conflict ? { label: '仅更新 sha256（保留输入以便覆盖）', onClick: () => void refreshAll(true) } : undefined} />
            )}

            <div className="wfe-drafts-editor">
              <div className="wfe-drafts-meta">
                <span>状态：{slot.loading ? '正在读取…' : loadError ? '无法确认' : !currentDraft?.exists ? '尚未创建' : currentDraft.template === true ? '模板原样' : currentDraft.template === null ? '已有文件（未比对模板）' : '已有内容'}</span>
                {slot.detail?.sha256 && <details className="wfe-drafts-hash"><summary>文件校验值</summary><code>{slot.detail.sha256}</code></details>}
                {(slot.detail?.updatedAt ?? slot.summary?.updatedAt) && <span>更新于 {new Date((slot.detail?.updatedAt ?? slot.summary?.updatedAt)!).toLocaleString('zh-CN')}</span>}
              </div>
              <textarea
                aria-label={meta.title}
                rows={14}
                disabled={slot.loading || slot.saving || !!loadError}
                value={slot.draftText}
                onChange={(e) => {
                  const val = e.target.value
                  setSlots((prev) => ({ ...prev, [active]: { ...prev[active], draftText: val } }))
                }}
                placeholder={meta.placeholder}
              />
              <div className="wfe-drafts-foot">
                <span className="wfe-hint">{slot.loading ? '正在读取…' : isDirty ? '有未保存更改' : loadError ? '工作稿未同步' : '已与项目文件同步'}</span>
                <button
                  type="button"
                  className="wfe-btn is-primary"
                  disabled={slot.loading || slot.saving || !!loadError || !isDirty}
                  onClick={() => void saveContent(active, slot.draftText)}
                >
                  {slot.saving ? '保存中…' : `保存 ${meta.filename}`}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
