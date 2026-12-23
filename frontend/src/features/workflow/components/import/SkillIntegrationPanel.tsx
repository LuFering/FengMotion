import { errorMessage } from '@/shared/lib/errorMessage'
/**
 * 「接入说明」面板：让用户把技能原文里的做法写成一份草稿。
 *
 * 事实边界（界面文案也这么说）：
 * - 技能原文保留在原包里，这里只保存草稿，不改原包；
 * - 检查只是静态 / 环境核对，**没有试跑过这个技能**；
 * - 状态（草稿 / 已检查）、检查结果、可否执行都只认服务端返回。
 *
 * 打开面板、编辑、保存都不会启动模型、脚本或渲染。
 */
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { ApiError } from '@/api/errors'
import {
  EXECUTION_LABEL,
  INPUT_KIND_LABEL,
  OUTPUT_KIND_LABEL,
  PURPOSE_LABEL,
  REQUIREMENT_KIND_LABEL,
  ROLE_OPTIONS,
  TRACK_LABEL,
  checkSkillIntegration,
  getSkillIntegration,
  prepareSkillIntegration,
  saveSkillIntegration,
  type SkillIntegration,
  type SkillIntegrationCheckStatus,
  type SkillIntegrationDriver,
  type SkillIntegrationExecution,
  type SkillIntegrationInputKind,
  type SkillIntegrationOutputKind,
  type SkillIntegrationPurpose,
  type SkillIntegrationRequirementKind,
  type SkillIntegrationSpec,
  type SkillIntegrationTrack,
} from '@/api/skillIntegrations'
import {
  ADVANCED_SECTIONS,
  applyAdvancedDrafts,
  draftFrom,
  draftWarnings,
  initialAdvancedDrafts,
  isIntegrationDirty,
  newStepId,
  normalizeRoles,
  parseAdvancedSection,
  rolesSummary,
  toggleRole,
  type AdvancedDrafts,
} from './skillIntegrationDraft'

type PanelMode = 'inline' | 'dialog'

interface PanelProps {
  skillId: string
  /** 源技能展示名（来自清点结果，不是接入说明字段） */
  skillName: string
  skillPath: string
  mode?: PanelMode
  onClose?: () => void
}

type LoadState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string; status: number | null }
  | { phase: 'ready'; fact: SkillIntegration }

const checkTone = (status: SkillIntegrationCheckStatus) => (status === 'passed' ? 'ok' : status === 'missing' ? 'bad' : 'warn')
const checkIcon = (status: SkillIntegrationCheckStatus) =>
  status === 'passed' ? SemIcons.check : status === 'missing' ? SemIcons.error : SemIcons.info

export function SkillIntegrationPanel(props: PanelProps) {
  return <SkillIntegrationEditor key={props.skillId} {...props} />
}

function SkillIntegrationEditor(props: PanelProps) {
  const { skillId, skillName, skillPath, mode = 'inline', onClose } = props
  const [load, setLoad] = useState<LoadState>({ phase: 'loading' })
  const [draft, setDraft] = useState<SkillIntegrationSpec>(() => draftFrom(null))
  const [advanced, setAdvanced] = useState<AdvancedDrafts>(() => initialAdvancedDrafts(draftFrom(null)))
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [problems, setProblems] = useState<Record<string, string[]>>({})
  const [busy, setBusy] = useState<'saving' | 'checking' | 'preparing' | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const adopt = useCallback((fact: SkillIntegration) => {
    const next = draftFrom(fact)
    setLoad({ phase: 'ready', fact })
    setDraft(next)
    setAdvanced(initialAdvancedDrafts(next))
    setProblems({})
    setActionError(null)
    setStale(false)
  }, [])

  const [attempt, setAttempt] = useState(0)
  const read = () => {
    setLoad({ phase: 'loading' })
    setActionError(null)
    setAttempt(value => value + 1)
  }
  useEffect(() => {
    let active = true
    const loadSkill = async () => {
      try {
        const fact = await getSkillIntegration(skillId)
        if (!active) return
        adopt(fact)
      } catch (err) {
        if (!active) return
        const notImplemented = err instanceof ApiError && (err.isNotFound || err.isCapabilityGap)
        setLoad({ phase: 'error', message: describeError(err), status: err instanceof ApiError ? err.httpStatus : null })
        if (notImplemented) setActionError('后端还没有这个接口时，这里只能查看说明，不能保存。')
      }
    }
    void loadSkill()
    return () => { active = false }
  }, [skillId, attempt, adopt])

  const savedSpec = load.phase === 'ready' ? load.fact.spec : null
  const dirty = isIntegrationDirty(savedSpec, draft) || (savedSpec !== null && Object.entries(advanced).some(([key,value])=>value.text!==JSON.stringify(savedSpec[key as keyof AdvancedDrafts],null,2)))

  useEffect(() => {
    if (!dirty) return
    const listener = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', listener)
    return () => window.removeEventListener('beforeunload', listener)
  }, [dirty])

  const requestClose = () => {
    if (dirty) { setConfirmLeave(true); return }
    onClose?.()
  }

  const patch = (next: Partial<SkillIntegrationSpec>) => { setDraft((prev) => ({ ...prev, ...next })); setNotice(null) }
  const patchDriver = (next: SkillIntegrationDriver | undefined) => patch({ driver: next })
  const prepare = async () => {
    if(load.phase!=='ready'||busy||dirty)return
    setBusy('preparing');setActionError(null)
    try {const fact=await prepareSkillIntegration(skillId,{expectedRevision:load.fact.revision});if(alive.current){adopt(fact);setNotice('已按原文整理为草稿，请核对。没有启动制作或执行技能脚本。')}}
    catch(error){if(alive.current)setActionError(describeError(error))}
    finally{if(alive.current)setBusy(null)}
  }

  const editAdvanced = (key: keyof AdvancedDrafts, text: string) => {
    const result = parseAdvancedSection(key, text)
    setAdvanced((prev) => ({ ...prev, [key]: { text, error: result.problems[0] ?? null } }))
    setProblems((prev) => ({ ...prev, [key]: result.problems }))
    setNotice(null)
  }

  const save = async () => {
    if (load.phase !== 'ready' || busy) return
    const merged = applyAdvancedDrafts(draft, advanced)
    setProblems(merged.problems)
    if (Object.keys(merged.problems).length > 0) {
      setAdvancedOpen(true)
      setActionError('高级区域里有不合契约的内容，先按下面的提示改完再保存。')
      return
    }
    setBusy('saving')
    setActionError(null)
    setNotice(null)
    try {
      const fact = await saveSkillIntegration(skillId, { expectedRevision: load.fact.revision, spec: merged.spec })
      if (!alive.current) return
      adopt(fact)
      setNotice(`已保存草稿（第 ${fact.revision} 版）。原包没有改动。`)
    } catch (err) {
      if (!alive.current) return
      if (err instanceof ApiError && (err.isPreconditionFailed || err.httpStatus === 409)) {
        setStale(true)
        setActionError('这份说明在别处被改过，你手上的改动没有保存。重新读取后再决定要不要保留。')
      } else {
        setActionError(describeError(err))
      }
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const check = async () => {
    if (load.phase !== 'ready' || busy) return
    setBusy('checking')
    setActionError(null)
    setNotice(null)
    try {
      const fact = await checkSkillIntegration(skillId, { expectedRevision: load.fact.revision })
      if (!alive.current) return
      adopt(fact)
      setNotice('检查完成：只核对了静态信息与环境，没有试跑技能。')
    } catch (err) {
      if (!alive.current) return
      if (err instanceof ApiError && (err.isPreconditionFailed || err.httpStatus === 409)) {
        setStale(true)
        setActionError('服务端已有更新的版本，这次检查没有执行。重新读取后再检查。')
      } else {
        setActionError(describeError(err))
      }
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const body = (
    <>
      <div className="sip-facts">
        <p className="sip-source">
          <b>原文保留在技能包里</b>
          <span>这里只记做法，不改 <code>{skillPath}</code>。</span>
        </p>
        <p className="sip-warn" role="note">
          <UiIcon icon={SemIcons.warning} size="xs" />这份说明不代表实际作品已经验证。
        </p>
      </div>

      {load.phase === 'loading' && <p className="sip-muted">正在读取接入说明…</p>}

      {load.phase === 'error' && (
        <NoticeBanner tone="error" title="读不到接入说明" body={load.message}
          action={{ label: '重新读取', onClick: () => void read() }} />
      )}

      {load.phase === 'ready' && (
        <>
          <StatusBar fact={load.fact} dirty={dirty} />

          {stale && (
            <NoticeBanner tone="warn" title="版本不一致" body={actionError}
              secondary={{ label: '重新读取（放弃我的改动）', onClick: () => void read() }}
              action={{ label: '保留我的改动', onClick: () => { setStale(false); setActionError(null) } }} />
          )}

          {!stale && actionError && <NoticeBanner tone="error" title={actionError} />}
          {notice && <p className="sip-notice" role="status">{notice}</p>}

          <div className="sip-grid">
            <label className="sip-field">
              <span>用途</span>
              <MenuSelect
                label="用途"
                value={draft.purpose}
                options={Object.entries(PURPOSE_LABEL).map(([value, label]) => ({ value, label }))}
                onChange={(value) => patch({ purpose: value as SkillIntegrationPurpose })}
                ariaLabel="用途"
                field
              />
            </label>
            <label className="sip-field">
              <span>制作方式</span>
              <MenuSelect
                label="制作方式"
                value={draft.execution}
                options={Object.entries(EXECUTION_LABEL).map(([value, label]) => ({ value, label }))}
                onChange={(value) => patch({ execution: value as SkillIntegrationExecution })}
                ariaLabel="制作方式"
                field
              />
            </label>
            <label className="sip-field">
              <span>时间轨</span>
              <MenuSelect
                label="时间轨"
                value={draft.tracks}
                options={Object.entries(TRACK_LABEL).map(([value, label]) => ({ value, label }))}
                onChange={(value) => patch({ tracks: value as SkillIntegrationTrack })}
                ariaLabel="时间轨"
                field
              />
            </label>
          </div>

          <fieldset className="sip-roles">
            <legend>能参与哪一步<small>可多选；有主工作流时这些能力仍然可取用</small></legend>
            <div className="sip-role-list">
              {ROLE_OPTIONS.map((option) => {
                const checked = normalizeRoles(draft.roles).includes(option.value)
                return (
                  <label key={option.value} className="sip-checkbox" data-checked={checked || undefined}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => { setDraft((prev) => toggleRole(prev, option.value, e.target.checked)); setNotice(null) }}
                    />
                    {option.label}
                  </label>
                )
              })}
            </div>
            <p className="sip-roles-note">{rolesSummary(draft.roles)}</p>
            {draft.purpose === 'helper' && (
              <p className="sip-roles-note">辅助能力可以在已有制作流程中使用，无需另外建立出片工作流。</p>
            )}
          </fieldset>

          {draft.execution === 'native-page' && (
            <fieldset className="sip-driver">
              <legend>网页驱动</legend>
              <label className="sip-field">
                <span>定位路径</span>
                <Input
                  value={draft.driver?.seek.path ?? ''}
                  onChange={(e) => patchDriver({ schemaVersion: 1, seek: { path: e.target.value, timeUnit: draft.driver?.seek.timeUnit ?? 'seconds' }, ready: draft.driver?.ready })}
                />
              </label>
              <label className="sip-field">
                <span>时间单位</span>
                <MenuSelect
                  label="时间单位"
                  value={draft.driver?.seek.timeUnit ?? 'seconds'}
                  options={[{ value: 'seconds', label: '秒' }, { value: 'milliseconds', label: '毫秒' }]}
                  onChange={(value) => patchDriver({ schemaVersion: 1, seek: { path: draft.driver?.seek.path ?? '', timeUnit: value as 'seconds' | 'milliseconds' }, ready: draft.driver?.ready })}
                  ariaLabel="时间单位"
                  field
                />
              </label>
              <label className="sip-field">
                <span>就绪标志（可空）</span>
                <Input
                  value={draft.driver?.ready?.path ?? ''}
                  onChange={(e) => {
                    const path = e.target.value
                    patchDriver({ schemaVersion: 1, seek: draft.driver?.seek ?? { path: '', timeUnit: 'seconds' }, ready: path ? { path, kind: draft.driver?.ready?.kind ?? 'function' } : undefined })
                  }}
                />
              </label>
              <label className="sip-field">
                <span>就绪类型</span>
                <MenuSelect
                  label="就绪类型"
                  value={draft.driver?.ready?.kind ?? 'function'}
                  options={[{ value: 'function', label: '函数' }, { value: 'promise', label: 'Promise' }]}
                  onChange={(value) => {
                    if (!draft.driver?.ready) return
                    patchDriver({ ...draft.driver, ready: { path: draft.driver.ready.path, kind: value as 'promise' | 'function' } })
                  }}
                  ariaLabel="就绪类型"
                  field
                  disabled={!draft.driver?.ready}
                />
              </label>
            </fieldset>
          )}

          <StepsEditor steps={draft.steps} onChange={(steps) => patch({ steps })} />

          <details className="sip-advanced" open={advancedOpen} onToggle={(e) => setAdvancedOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary>高级：输入 / 依赖条件 / 自检项 / 产物<span>{ADVANCED_SECTIONS.reduce((sum, s) => sum + countItems(advanced[s.key].text), 0)}</span></summary>
            {ADVANCED_SECTIONS.map((section) => (
              <div className="sip-json" key={section.key} data-invalid={problems[section.key]?.length ? true : undefined}>
                <label className="sip-field">
                  <span>{section.title}<small>{section.hint}</small></span>
                  <Textarea
                    className="sip-json-input"
                    spellCheck={false}
                    value={advanced[section.key].text}
                    aria-invalid={problems[section.key]?.length ? true : undefined}
                    onChange={(e) => editAdvanced(section.key, e.target.value)}
                  />
                </label>
                {problems[section.key]?.length ? (
                  <ul className="sip-problems" role="alert">
                    {problems[section.key].map((p, i) => <li key={i}>{p}</li>)}
                  </ul>
                ) : null}
              </div>
            ))}
          </details>

          <ChecksList checks={load.fact.checks} checkedAt={load.fact.checkedAt} executionReady={load.fact.executionReady} />

          <div className="sip-footer">
            <div className="sip-footer-actions">
              <Button variant="outline" size="sm" disabled={dirty || busy !== null} onClick={() => void prepare()}>{busy==='preparing'?'正在读原文…':'按原文整理草稿'}</Button>
              <Button variant="outline" size="sm" disabled={dirty || busy !== null || load.phase !== 'ready' || load.fact.revision===0} onClick={() => void check()} title={dirty ? '先保存草稿，再检查' : undefined}>
                {busy === 'checking' ? '正在检查…' : '检查'}
              </Button>
              <Button size="sm" disabled={(!dirty && load.phase==='ready' && load.fact.revision>0) || busy !== null} onClick={() => void save()}>
                {busy === 'saving' ? '正在保存…' : '保存草稿'}
              </Button>
              {dirty && <span className="sip-dirty">未保存</span>}
            </div>
            {draftWarnings(draft).length > 0 && (
              <ul className="sip-hints">{draftWarnings(draft).map((w, i) => <li key={i}>{w}</li>)}</ul>
            )}
          </div>
        </>
      )}

      {confirmLeave && (
        <div className="sip-alert" data-tone="warn" role="alertdialog" aria-label="离开前确认">
          <b>接入说明还没保存</b>
          <p>离开后这些改动会丢失。</p>
          <div className="sip-actions">
            <Button variant="ghost" size="sm" onClick={() => setConfirmLeave(false)}>留在这里</Button>
            <Button variant="outline" size="sm" onClick={() => { setConfirmLeave(false); setDraft(draftFrom(load.phase === 'ready' ? load.fact : null)); onClose?.() }}>放弃并关闭</Button>
          </div>
        </div>
      )}
    </>
  )

  if (mode === 'dialog') {
    return (
      <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
        <DialogContent className="sip-dialog" onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>接入说明 · {skillName}</DialogTitle>
            <DialogDescription>从技能原文整理出做法，保存为草稿，不改原包。</DialogDescription>
          </DialogHeader>
          <div className="sip-body">{body}</div>
        </DialogContent>
      </Dialog>
    )
  }
  return <div className="sip-panel">{body}</div>
}

function StatusBar({ fact, dirty }: { fact: SkillIntegration; dirty: boolean }) {
  return (
    <dl className="sip-status">
      <div><dt>说明</dt><dd data-status={fact.status}>{fact.status === 'checked' ? '已检查' : '草稿'}{dirty && ' · 有未保存改动'}</dd></div>
      <div><dt>版本</dt><dd className="tabular-nums">第 {fact.revision} 版</dd></div>
      <div><dt>条件</dt><dd data-ready={fact.executionReady}>{fact.executionReady ? '基础条件已核对' : '基础条件待核对'}</dd></div>
      <div><dt>来源</dt><dd className="sip-hash" title={fact.source.contentHash}>@{fact.source.commitSha.slice(0, 7)} · {fact.source.skillPath}</dd></div>
    </dl>
  )
}

function StepsEditor({ steps, onChange }: { steps: SkillIntegrationSpec['steps']; onChange: (steps: SkillIntegrationSpec['steps']) => void }) {
  const update = (index: number, patchStep: Partial<SkillIntegrationSpec['steps'][number]>) =>
    onChange(steps.map((s, i) => (i === index ? { ...s, ...patchStep } : s)))
  return (
    <section className="sip-steps">
      <header>
        <h4>步骤<span>{steps.length}</span></h4>
        <Button variant="outline" size="sm" onClick={() => onChange([...steps, { id: newStepId(steps), title: '', instruction: '', sourceRef: '', outputs: [], checkpoint: false }])}>增加步骤</Button>
      </header>
      {steps.length === 0 && <p className="sip-muted">还没有步骤。按原文的先后一条条写；写不完也可以先存草稿。</p>}
      <ol>
        {steps.map((step, index) => (
          <li key={step.id} className="sip-step">
            <div className="sip-step-head">
              <span className="sip-step-no tabular-nums">{index + 1}</span>
              <Input
                value={step.title}
                placeholder="这一步做什么"
                aria-label={`第 ${index + 1} 步标题`}
                onChange={(e) => update(index, { title: e.target.value })}
              />
              <Button variant="ghost" size="sm" onClick={() => onChange(steps.filter((_, i) => i !== index))} aria-label={`删除第 ${index + 1} 步`}>删除</Button>
            </div>
            <Textarea
              value={step.instruction}
              placeholder="具体做法"
              aria-label={`第 ${index + 1} 步说明`}
              onChange={(e) => update(index, { instruction: e.target.value })}
            />
            <div className="sip-step-foot">
              <label className="sip-field">
                <Input
                  value={step.sourceRef}
                  placeholder="出处，如 SKILL.md#L12-L30"
                  aria-label={`第 ${index + 1} 步出处`}
                  onChange={(e) => update(index, { sourceRef: e.target.value })}
                />
              </label>
              <label className="sip-checkbox">
                <input
                  type="checkbox"
                  checked={step.checkpoint}
                  onChange={(e) => update(index, { checkpoint: e.target.checked })}
                />
                停下等我确认
              </label>
              <label className="sip-field sip-step-outputs">
                <span>这一步的产出</span>
                <Input
                  value={step.outputs.join('、')}
                  placeholder="例如 refs、成片；没有就留空"
                  aria-label={`第 ${index + 1} 步的产出`}
                  onChange={(e) => update(index, { outputs: e.target.value.split(/[、,，]/).map((v) => v.trim()).filter(Boolean) })}
                />
              </label>
              <label className="sip-field sip-step-outputs">
                <span>允许修改的文件范围</span>
                <Input value={(step.allowedWrites ?? []).join('、')} aria-label={`第 ${index + 1} 步允许修改的文件范围`}
                  placeholder="例如 plan.json、public/samples/；* 表示整个工程"
                  onChange={(e)=>update(index,{allowedWrites:e.target.value.split(/[、,，]/).map(v=>v.trim()).filter(Boolean)})} />
              </label>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function ChecksList({ checks, checkedAt, executionReady }: { checks: SkillIntegration['checks']; checkedAt: string | null; executionReady: boolean }) {
  return (
    <section className="sip-checks">
      <header>
        <h4>检查结果</h4>
        <span className="sip-muted">{checkedAt ? `检查于 ${new Date(checkedAt).toLocaleString('zh-CN')}` : '还没检查过'}</span>
      </header>
      {checks.length === 0 ? (
        <p className="sip-muted">没有检查记录。</p>
      ) : (
        <ul>
          {checks.map((c) => (
            <li key={c.id} data-tone={checkTone(c.status)}>
              <UiIcon icon={checkIcon(c.status)} size="xs" />
              <div>
                <b>{c.label}</b>
                <span data-status={c.status}>{checkStatusText(c.status)}</span>
                {c.message && <p>{c.message}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="sip-muted">
        {executionReady ? '基础条件已核对；按需使用的分支仍要单独确认，也不代表已经做出合格作品。' : '检查只核对说明与环境，不运行技能脚本，也不代表已经能做片。'}
      </p>
    </section>
  )
}

const CHECK_STATUS_TEXT: Record<SkillIntegrationCheckStatus, string> = { passed: '已满足', missing: '缺条件', unverified: '未核实' }
const checkStatusText = (status: SkillIntegrationCheckStatus) => CHECK_STATUS_TEXT[status]

function countItems(text: string): number {
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.message.trim() || `请求失败（${err.code}）`
  return errorMessage(err, '请求失败')
}

/* 供高级区域之外的标签复用（避免调用方再抄一份映射） */
export const INTEGRATION_INPUT_KIND_LABEL: Record<SkillIntegrationInputKind, string> = INPUT_KIND_LABEL
export const INTEGRATION_REQUIREMENT_KIND_LABEL: Record<SkillIntegrationRequirementKind, string> = REQUIREMENT_KIND_LABEL
export const INTEGRATION_OUTPUT_KIND_LABEL: Record<SkillIntegrationOutputKind, string> = OUTPUT_KIND_LABEL
