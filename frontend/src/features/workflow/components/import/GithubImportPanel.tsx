import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { studioHttpApi } from '@/api'
import { extractPresetValidationErrors, type SkillPackage, type WorkflowPreset } from '@/api/skillPresets'
import { ImportAddressStep } from './ImportAddressStep'
import type { SkillIntegration } from '@/api/skillIntegrations'
import { PackageInventoryStep } from './PackageInventoryStep'
import { PresetReview } from './PresetReview'
import { useMappingGeneration } from './useMappingGeneration'
import { IMPORT_STEPS, STATUS_LABEL, packageLabel, shortSha, importLeaveRisk, type View, type ImportStep } from './importDisplay'
import '@/features/workflow/styles/github-import.css'
import { refreshSkills } from '@/features/skills/model/skillChoice'
import { listSkills, type AvailableSkill } from '@/api/skills'

/**
 * 从 GitHub 导入：地址 → 清点 → 生成 → 审阅 → 启用，五步在一个面板里走完。
 * 左栏是已导入的 Skill 包，各自生成的预设挂在包下面；启用后可以直接用它新建工作流。
 */
export function GithubImportPanel(props: {
  open: boolean
  onClose: () => void
  onPresetsChanged?: () => void
  onUsePreset: (preset: WorkflowPreset) => void
  onCreateWorkflow: (skill: AvailableSkill, integration: SkillIntegration) => void
}) {
  const { open, onClose, onPresetsChanged, onUsePreset, onCreateWorkflow } = props
  const [packages, setPackages] = useState<SkillPackage[] | null>(null)
  const [presets, setPresets] = useState<WorkflowPreset[]>([])
  const [details, setDetails] = useState<Record<string, SkillPackage>>({})
  const [availableSkills, setAvailableSkills] = useState<AvailableSkill[] | null>(null)
  const [skillListError, setSkillListError] = useState('')
  const [selection, setView] = useState<View | null>(null)
  const view = useMemo<View>(() => selection ?? (packages?.length ? { kind: 'package', id: packages[0].id } : { kind: 'import' }), [selection, packages])
  const [listError, setListError] = useState('')
  const [presetListError, setPresetListError] = useState('')
  const [notice, setNotice] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  /** 关闭前确认：有正在进行的导入 / 生成，或停在未保存的预设草稿审阅时，不静默关掉丢工作 */
  const [confirmClose, setConfirmClose] = useState(false)
  /** 子步骤上报的「进行中」：地址步的下载清点、审阅步的保存 / 启用 / 归档 */
  const [addressBusy, setAddressBusy] = useState(false)
  const [reviewBusy, setReviewBusy] = useState(false)
  const [reviewDirty, setReviewDirty] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  /* 子步骤状态回调：引用稳定，避免子组件每次父渲染都重跑上报 effect */
  const onReviewState = useCallback((next: { dirty: boolean; busy: boolean }) => {
    setReviewDirty(next.dirty)
    setReviewBusy(next.busy)
  }, [])
  const onAddressBusy = useCallback((busy: boolean) => setAddressBusy(busy), [])

  const listRequest = useRef(0)
  const skillsRequest = useRef(0)
  const refresh = useCallback(() => {
    const token = ++listRequest.current
    const api = studioHttpApi().skillPresets
    return Promise.all([
      api.listSkillPackages(),
      api.listPresets('all').then((list) => ({ list })).catch((error: unknown) => ({ error })),
    ]).then(([pkgs, presetResult]) => {
      if (token !== listRequest.current) return null
      setPackages(pkgs)
      if ('list' in presetResult) {
        setPresets(presetResult.list.filter((preset) => preset.status !== 'archived'))
        setPresetListError('')
      } else {
        setPresets([])
        setPresetListError(extractPresetValidationErrors(presetResult.error)[0]?.trim() || '技能预设暂时读不到。')
      }
      setListError('')
      return pkgs
    }).catch((err: unknown) => {
      if (token !== listRequest.current) return null
      setPackages((prev) => prev ?? [])
      setListError(extractPresetValidationErrors(err)[0]?.trim() || '读取失败')
      return null
    })
  }, [])

  const refreshAvailableSkills = useCallback(() => {
    const token = ++skillsRequest.current
    return listSkills().then(next => {
      if (token !== skillsRequest.current) return
      setAvailableSkills(Array.isArray(next) ? next : [])
      setSkillListError('')
    }).catch((error: unknown) => {
      if (token !== skillsRequest.current) return
      setAvailableSkills(null)
      setSkillListError(errorMessage(error, '技能清单暂时读不到。'))
    })
  }, [])

  /* 打开时（父组件只在打开时挂载本面板，状态每次从头开始）：有包就停在第一个包，没有就停在填地址 */
  useEffect(() => {
    if (!open) return
    void refresh()
    void refreshAvailableSkills()
  }, [open, refresh, refreshAvailableSkills])

  const presetOf = view.kind === 'preset' ? presets.find((p) => p.id === view.id) ?? null : null
  const packageId = view.kind === 'package' ? view.id : presetOf?.skillPackageId ?? null

  /* 每个包每次只读一回详情：以前依赖 details，后端返回 report: null 时读完又触发自己，无限刷请求。
     读到了但清点结果为空，就如实显示并给「重新读取」，由用户决定是否再请求。 */
  const requested = useRef(new Set<string>())
  const [detailTick, setDetailTick] = useState(0)
  const [detailFailure, setDetailFailure] = useState<{ id: string; message: string } | null>(null)
  useEffect(() => {
    const inFlight = requested.current
    if (!open || !packageId || inFlight.has(packageId)) return
    inFlight.add(packageId)
    let alive = true
    let settled = false
    void studioHttpApi().skillPresets.getSkillPackage(packageId)
      .then((d) => {
        if (!alive) return
        if (d.id !== packageId) throw new Error('技能包与当前选择不一致。')
        settled = true
        setDetailFailure(null)
        setDetails((prev) => ({ ...prev, [d.id]: d }))
      })
      .catch((err) => {
        if (!alive) return
        settled = true
        inFlight.delete(packageId)
        setDetailFailure({ id: packageId, message: extractPresetValidationErrors(err)[0]?.trim() || '暂时读不到清点报告。' })
      })
    return () => { alive = false; if (!settled) inFlight.delete(packageId) }
  }, [open, packageId, detailTick])
  const rereadDetail = (id: string) => { requested.current.delete(id); setDetailFailure(null); setDetailTick((n) => n + 1) }

  const generation = useMappingGeneration(view.kind === 'package' ? view.id : null, {
    onDone: (preset) => {
      setPresets((prev) => [preset, ...prev.filter((p) => p.id !== preset.id)])
      setPresetListError('')
      setView({ kind: 'preset', id: preset.id })
      setNotice('预设草稿已生成，并通过了格式和职责校验。逐项看一遍，再启用。')
      onPresetsChanged?.()
    },
    onCancelled: () => setNotice('已取消生成'),
  })

  /* Esc 关闭；焦点留在面板里。有关闭风险时先内联确认，不直接关。 */
  const leaveRisk = importLeaveRisk(
    view,
    Boolean(generation.generating) || addressBusy || reviewBusy,
    view.kind === 'preset' && presetOf?.status === 'draft' && reviewDirty,
  )
  const requestClose = useCallback(() => {
    if (leaveRisk) { setConfirmClose(true); return }
    onClose()
  }, [leaveRisk, onClose])
  useEffect(() => {
    if (!open) return
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const host = dialog.current
    const address = host?.querySelector<HTMLInputElement>('.gi-address input')
    ;(address ?? host)?.focus()
    return () => { if (origin?.isConnected) origin.focus() }
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (e.key === 'Tab' && !document.querySelector('[data-radix-popper-content-wrapper]')) {
        const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>('input:enabled, button:enabled, textarea:enabled, a[href], [tabindex="0"]') ?? [])
          .filter(node => node.getClientRects().length && node.tabIndex >= 0)
        const index = focusable.indexOf(document.activeElement as HTMLElement)
        if (index < 0 || (e.shiftKey ? index === 0 : index === focusable.length - 1)) {
          e.preventDefault()
          focusable.at(e.shiftKey ? -1 : 0)?.focus()
        }
      }
      if (e.key !== 'Escape') return
      /* 输入法组合中（中文 / 日文候选）的 Esc 是在取消候选，不是关面板 */
      if (e.isComposing || e.keyCode === 229) return
      if (document.querySelector('[data-radix-popper-content-wrapper]')) return
      requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, requestClose])
  /* 风险解除（生成结束 / 草稿保存或启用）后确认条自动失效：渲染时派生，不在 effect 里 setState */
  const showConfirmClose = confirmClose && leaveRisk

  const step: ImportStep = useMemo(() => {
    if (view.kind === 'import') return 0
    if (view.kind === 'package') return generation.generating?.packageId === view.id ? 2 : 1
    return presetOf?.status === 'active' ? 4 : 3
  }, [view, generation.generating, presetOf])

  if (!open) return null

  const byPackage = (id: string) => presets.filter((p) => p.skillPackageId === id)
  const orphans = presets.filter((p) => !packages?.some((pkg) => pkg.id === p.skillPackageId))
  const current = packageId ? details[packageId] : null

  const removePackage = async (id: string) => {
    try {
      await studioHttpApi().skillPresets.deleteSkillPackage(id)
      setDeleting(null)
      const pkgs = await refresh()
      if (packageId === id) setView(pkgs?.length ? { kind: 'package', id: pkgs[0].id } : { kind: 'import' })
      setNotice('已删除 Skill 包。用它生成的预设保留，但草稿不能再修改。')
    } catch (err) {
      setNotice(extractPresetValidationErrors(err)[0]?.trim() || '删除失败')
    }
  }

  const presetRow = (p: WorkflowPreset) => (
    <button key={p.id} type="button" className="gi-rail-preset" aria-current={view.kind === 'preset' && view.id === p.id ? 'true' : undefined}
            onClick={() => { setNotice(''); setView({ kind: 'preset', id: p.id }) }}>
      <span>{p.name || p.mapping.name || p.skillPath}</span>
      <em className="gi-status" data-status={p.status}>{STATUS_LABEL[p.status]}</em>
    </button>
  )

  return (
    <div className="gi-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose() }}>
      <div className="gi-dialog" role="dialog" aria-modal="true" aria-labelledby="gi-title" tabIndex={-1} ref={dialog}>
        {showConfirmClose && (
          <div className="gi-alert" data-tone="warn" role="alertdialog" aria-label="关闭确认">
            <p>导入或配置尚未完成，确认放弃并关闭？</p>
            <div className="gi-rail-confirm">
              <button type="button" className="wf-secondary sm" onClick={() => { setConfirmClose(false); onClose() }}>确认关闭</button>
              <button type="button" className="wf-primary sm" onClick={() => { setConfirmClose(false); dialog.current?.focus() }}>继续编辑</button>
            </div>
          </div>
        )}
        <header className="gi-top">
          <h2 id="gi-title">从 GitHub 导入</h2>
          <ol className="gi-stepper" aria-label="导入进度">
            {IMPORT_STEPS.map((label, i) => {
              /* 第九轮 N-FE-C：导入 + 清点完成即已可用，「清点」直接打勾；生成 / 审阅 / 启用是可选的预设流程，单独淡显 */
              const done = i < step || (i === 1 && step >= 1)
              const current = !done && i === step
              const optional = i >= 2 && !done && !current
              return (
                <li key={label} data-state={done ? 'done' : current ? 'current' : undefined} data-optional={optional || undefined}
                    aria-current={current || (i === 1 && step === 1) ? 'step' : undefined}>
                  {i === 2 && <em className="gi-stepper-opt">可选</em>}
                  <span className="gi-stepper-dot">{done ? <UiIcon icon={SemIcons.check} size="xs" /> : i + 1}</span>{label}
                </li>
              )
            })}
          </ol>
          <button type="button" className="wf-icon" aria-label="关闭" onClick={requestClose}><UiIcon icon={SemIcons.close} size="md" /></button>
        </header>

        <div className="gi-body">
          <aside className="gi-rail" aria-label="已导入的 Skill 包">
            <button type="button" className="gi-rail-new" aria-current={view.kind === 'import' ? 'true' : undefined} onClick={() => { setNotice(''); setView({ kind: 'import' }) }}>
              <UiIcon icon={SemIcons.plus} size="sm" />导入新仓库
            </button>
            <div className="gi-rail-label">已导入<span>{packages?.length ?? ''}</span></div>
            {/* 骨架沿用真实包行（.gi-rail-pkg-main：名称 b + 提交 small 两行），读完不跳 */}
            {packages === null && (
              <div role="status" aria-label="正在读取已导入的 Skill 包">
                {[70, 52].map((w) => (
                  <div key={w} className="gi-rail-group gi-rail-skel" aria-hidden="true">
                    <div className="gi-rail-pkg">
                      <span className="gi-rail-pkg-main">
                        <b><span className="fm-skeleton-line" style={{ display: 'inline-block', verticalAlign: 'middle', width: `${w}%`, height: '0.72em' }} />{'​'}</b>
                        <small><span className="fm-skeleton-line" style={{ display: 'inline-block', verticalAlign: 'middle', width: '40%', height: '0.72em' }} />{'​'}</small>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {packages?.length === 0 && !listError && <p className="gi-muted gi-rail-note">还没有导入过</p>}
            {listError && <NoticeBanner tone="error" className="gi-rail-note" title={listError} action={{ label: '重试读取', onClick: () => void refresh() }} />}
            {packages?.map((p) => (
              <div key={p.id} className="gi-rail-group">
                <div className="gi-rail-pkg" aria-current={view.kind === 'package' && view.id === p.id ? 'true' : undefined}>
                  <button type="button" className="gi-rail-pkg-main" onClick={() => { setNotice(''); setDeleting(null); setView({ kind: 'package', id: p.id }) }}>
                    <b>{packageLabel(p)}</b>
                    <small>@{shortSha(p.commitSha)}{p.subPath ? ` · ${p.subPath}` : ''}</small>
                  </button>
                  <button type="button" className="wf-icon gi-rail-del" aria-label={`删除 ${packageLabel(p)}`} title="删除 Skill 包" onClick={() => setDeleting(deleting === p.id ? null : p.id)}>
                    <UiIcon icon={SemIcons.trash} size="sm" />
                  </button>
                </div>
                {deleting === p.id && (
                  <div className="gi-rail-confirm">
                    <span>删除包和下载的文件？</span>
                    <button type="button" className="wf-secondary sm" onClick={() => setDeleting(null)}>取消</button>
                    <button type="button" className="wf-danger sm" onClick={() => void removePackage(p.id)}>删除</button>
                  </div>
                )}
                {byPackage(p.id).length > 0 && <div className="gi-rail-presets">{byPackage(p.id).map(presetRow)}</div>}
              </div>
            ))}
            {orphans.length > 0 && (
              <div className="gi-rail-group">
                <div className="gi-rail-label">来源已删除</div>
                <div className="gi-rail-presets">{orphans.map(presetRow)}</div>
              </div>
            )}
          </aside>

          <main className="gi-main">
            <div className="gi-main-inner">
              {notice && view.kind !== 'preset' && <div className="gi-alert" data-tone="ok" role="status">
                <p>{notice}</p>
                {view.kind === 'package' && current?.report?.skills && current.report.skills.length > 1 && <p className="gi-muted">可在下面选择一个 Skill 创建工作流。</p>}
                {view.kind === 'package' && skillListError && <button type="button" className="wf-secondary sm" onClick={() => { setSkillListError(''); void refreshAvailableSkills() }}>重试读取技能</button>}
              </div>}
              {view.kind === 'package' && presetListError && (
                <NoticeBanner tone="warn" title="技能预设列表暂时读不到" body="已导入的 Skill 仍可直接创建工作流。"
                  action={{ label: '重试读取预设', onClick: () => void refresh() }} />
              )}
              {view.kind === 'import' && (
                <ImportAddressStep onEdit={() => { if (!selection) setView({ kind: 'import' }) }} onBusyChange={onAddressBusy} onImported={(res) => {
                  setDetails((prev) => ({ ...prev, [res.skillPackage.id]: res.skillPackage }))
                  setView({ kind: 'package', id: res.skillPackage.id })
                  /* 导入即可用（契约 skills.md §1）：包里的每个 SKILL.md 立刻进技能清单，不必先生成视频类型 */
                  const skillCount = res.skillPackage.report?.skills?.length ?? 0
                  const ready = skillCount > 0
                    ? `包里有 ${skillCount} 个技能，已可在创作时使用：首页、对话、工作台输入框旁的「技能」里选它，或保持「自动」让 Agent 按需求匹配。`
                    : '这个包里没有找到 SKILL.md，创作时不会出现在技能里。'
                  setNotice(res.reused ? `这个 commit（${shortSha(res.skillPackage.commitSha)}）已经导入过。${ready}` : ready)
                  void refreshSkills()
                  void refreshAvailableSkills()
                  void refresh()
                }} />
              )}
              {view.kind === 'package' && (detailFailure?.id === view.id
                ? <NoticeBanner tone="error" title="清点结果读取失败" body={detailFailure.message}
                    action={{ label: '重新读取', onClick: () => rereadDetail(view.id) }} />
                : current && !current.report
                ? <div className="gi-alert" role="status">
                    <b>清点结果还没有生成</b>
                    <p className="gi-muted">包已导入，但后端还没有给出清点报告。</p>
                    <button type="button" className="wf-secondary sm" onClick={() => rereadDetail(current.id)}>重新读取</button>
                  </div>
                : current
                ? <PackageInventoryStep key={current.id}
                    pkg={current}
                    presets={byPackage(current.id)}
                    availableSkills={availableSkills?.filter((skill) => skill.packageId === current.id) ?? null}
                    skillListError={skillListError}
                    onRetrySkills={() => { setSkillListError(''); void refreshAvailableSkills() }}
                    generating={generation.generating}
                    elapsedMs={generation.elapsedMs}
                    failure={generation.failure}
                    onGenerate={(path) => { setNotice(''); void generation.start(path) }}
                    onCancel={() => void generation.cancel()}
                    onOpenPreset={(p) => { setNotice(''); setView({ kind: 'preset', id: p.id }) }}
                    onCreateWorkflow={onCreateWorkflow}
                  />
                : <p className="gi-muted">正在读取清点结果…</p>)}
              {view.kind === 'preset' && (presetOf
                ? <>
                    {notice && <p className="gi-alert" data-tone="ok" role="status">{notice}</p>}
                    <PresetReview
                      key={presetOf.id}
                      preset={presetOf}
                      onUpdated={(next, event) => {
                        setPresets((prev) => prev.map((x) => (x.id === next.id ? next : x)))
                        if (event === 'activated') setNotice('')
                        onPresetsChanged?.()
                      }}
                      onArchived={(id) => {
                        setPresets((prev) => prev.filter((x) => x.id !== id))
                        setView(presetOf.skillPackageId && packages?.some((p) => p.id === presetOf.skillPackageId) ? { kind: 'package', id: presetOf.skillPackageId } : { kind: 'import' })
                        setNotice('预设已归档')
                        onPresetsChanged?.()
                      }}
                      onStateChange={onReviewState}
                      onUse={onUsePreset}
                    />
                  </>
                : <p className="gi-muted">这个预设已经不在了。</p>)}
            </div>
          </main>
        </div>
      </div>
    </div>
  )
}
