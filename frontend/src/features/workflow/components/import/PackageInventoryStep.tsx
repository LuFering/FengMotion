import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useLayoutEffect, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { SkillPackage, WorkflowPreset } from '@/api/skillPresets'
import type { AvailableSkill } from '@/api/skills'
import type { GenerationFailure, GenerationState } from './useMappingGeneration'
import { STAGE_LABEL, STATUS_LABEL, formatBytes, formatElapsed, groupProblems, packageLabel, problemLabel, shortSha } from './importDisplay'
import { generateSkillIntegration, getSkillIntegration, type SkillIntegration } from '@/api/skillIntegrations'
import { errorMessage } from '@/shared/lib/errorMessage'
import { Button } from '@/shared/ui/button'
import { workflowGenerationIssue } from './skillIntegrationDraft'
import { SkillIntegrationPanel } from './SkillIntegrationPanel'

/**
 * 清点导入内容，生成步骤工作流或选做预设。
 * 脚本、命令和依赖的明细收在下面，需要时再展开。
 */
export function PackageInventoryStep(props: {
  pkg: SkillPackage
  presets: WorkflowPreset[]
  availableSkills: AvailableSkill[] | null
  skillListError: string
  onRetrySkills: () => void
  generating: GenerationState | null
  elapsedMs: number
  failure: GenerationFailure | null
  onGenerate: (skillPath: string) => void
  onCancel: () => void
  onOpenPreset: (preset: WorkflowPreset) => void
  onCreateWorkflow: (skill: AvailableSkill, integration: SkillIntegration) => void
}) {
  const { pkg, presets, availableSkills, skillListError, onRetrySkills, generating, elapsedMs, failure, onGenerate, onCancel, onOpenPreset, onCreateWorkflow } = props
  // 接入说明面板：每个技能行一个，展开时读取服务端事实；开在 report 判空之前，避免条件 Hook。
  const [integrationFor, setIntegrationFor] = useState<string | null>(null)
  const [building, setBuilding] = useState<string | null>(null)
  const [issue, setIssue] = useState<{ id: string; text: string } | null>(null)
  const request = useRef<symbol | null>(null)
  useLayoutEffect(() => () => { request.current = null }, [])

  async function generate(skill: AvailableSkill) {
    if (request.current) return
    const token = Symbol()
    request.current = token
    setBuilding(skill.id)
    setIssue(null)
    try {
      const current = await getSkillIntegration(skill.id)
      if (request.current !== token) return
      const result = await generateSkillIntegration(skill.id, current.revision)
      if (request.current !== token) return
      const reason = workflowGenerationIssue(result)
      if (reason) setIssue({ id: skill.id, text: reason })
      else onCreateWorkflow(skill, result)
    } catch (error) {
      if (request.current === token) setIssue({ id: skill.id, text: errorMessage(error, '生成失败，请重试或编辑接入说明。') })
    } finally {
      if (request.current === token) {
        request.current = null
        setBuilding(null)
      }
    }
  }
  const report = pkg.report
  if (!report) return <p className="gi-muted">正在读取清点结果…</p>

  const single = report.skills.length === 1
  const busyHere = generating?.packageId === pkg.id
  const commands = report.instructedCommands.length
  const license = report.license.spdx || 'unknown'

  return (
    <div className="gi-inventory">
      <header className="gi-head">
        <h3>{packageLabel(pkg)}</h3>
        <p className="gi-meta">
          <a href={`https://github.com/${pkg.owner}/${pkg.repo}/tree/${pkg.commitSha}${pkg.subPath ? `/${pkg.subPath}` : ''}`} target="_blank" rel="noreferrer" className="gi-mono" title={pkg.commitSha}>@{shortSha(pkg.commitSha)}</a>
          {pkg.subPath && <><i />子目录 <code>{pkg.subPath}</code></>}
          <i />{report.summary.files} 个文件 · {formatBytes(report.summary.totalBytes)}
          <i />导入于 {new Date(pkg.importedAt).toLocaleDateString('zh-CN')}
        </p>
      </header>

      <dl className="gi-facts">
        <div><dt>Skill</dt><dd>{report.skills.length} 个</dd></div>
        <div><dt>脚本</dt><dd>{report.scripts.length} 个<small>均未运行</small></dd></div>
        <div data-tone={commands ? 'warn' : undefined}><dt>要求运行的命令</dt><dd>{commands} 条{commands > 0 && <small>审阅时由你决定</small>}</dd></div>
        <div data-tone={license === 'unknown' ? 'warn' : undefined}><dt>许可证</dt><dd>{license === 'unknown' ? '未识别' : license}</dd></div>
      </dl>

      {report.warnings.length > 0 && (
        <div className="gi-alert" data-tone="warn">
          <b>清点时发现</b>
          <ul>{report.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}

      <section className="gi-section">
        <h4>{single ? '从 Skill 创建工作流' : '选择 Skill 创建工作流'}</h4>
        {report.skills.length > 0 && <p className="gi-muted">优先读取已有说明和包内规则。必要时会把技能文档交给文本模型整理。生成后不会自动开始制作。</p>}
        {report.skills.length === 0 && <p className="gi-muted">这个包里没有 SKILL.md，不能创建工作流。</p>}
        {skillListError && <NoticeBanner tone="error" title="技能清单暂时读不到，不能创建工作流。"
          action={{ label: '重试读取', onClick: onRetrySkills }} />}
        <ul className="gi-skills">
          {report.skills.map((s) => {
            const existing = presets.filter((p) => p.skillPath === s.path)
            const running = busyHere && generating?.skillPath === s.path
            const failed = failure?.skillPath === s.path && !running ? failure : null
            const blocked = !!building || (!!generating && !running)
            const sourceSkill = availableSkills?.find((skill) => skill.packageId === pkg.id && skill.skillPath === s.path)
            return (
              <li key={s.path} className="gi-skill" data-running={running || undefined}>
                <div className="gi-skill-main">
                  <div className="gi-skill-copy">
                    <b>{s.name || s.directory || s.path}</b>
                    <code>{s.path}</code>
                    {s.description && <SkillDescription text={s.description} />}
                    {s.frontmatterError && <p className="gi-bad-text">frontmatter 解析失败：{s.frontmatterError}</p>}
                  </div>
                  <div className="gi-skill-actions">
                    {sourceSkill?.enabled && <Button className="wf-primary sm" size="sm" disabled={!!building || !!generating} onClick={() => void generate(sourceSkill)}>
                      {building === sourceSkill.id ? '正在解析与检查…' : '生成工作流'}
                    </Button>}
                    {sourceSkill && !sourceSkill.enabled && <span className="gi-muted">技能已停用</span>}
                    {availableSkills && !sourceSkill && !skillListError && <span className="gi-muted">技能尚未进入可用清单</span>}
                    <button
                      type="button"
                      className="wf-secondary sm"
                      disabled={!!building}
                      aria-expanded={integrationFor === s.path}
                      onClick={() => setIntegrationFor((prev) => (prev === s.path ? null : s.path))}
                    >
                      接入说明
                    </button>
                    {existing.map((p) => (
                      <button key={p.id} type="button" className="gi-chip" data-status={p.status} onClick={() => onOpenPreset(p)} title={`打开${STATUS_LABEL[p.status]}「${p.name || p.mapping.name}」`}>
                        {STATUS_LABEL[p.status]}<UiIcon icon={SemIcons.forward} size="xs" />
                      </button>
                    ))}
                    {!running && (
                      <button type="button" className="wf-secondary sm" disabled={blocked} onClick={() => onGenerate(s.path)}
                        title={blocked ? '另一个预设正在生成，完成后再试' : undefined}>
                        {existing.length ? '重新生成预设' : '选做技能预设'}
                      </button>
                    )}
                  </div>
                </div>

                {sourceSkill && issue?.id === sourceSkill.id && (
                  <NoticeBanner tone="warn" title={issue.text}
                    action={{ label: '查看接入说明', onClick: () => setIntegrationFor(s.path) }} />
                )}
                {integrationFor === s.path && sourceSkill && (
                  <SkillIntegrationPanel
                    key={sourceSkill.id}
                    skillId={sourceSkill.id}
                    skillName={sourceSkill.name || s.name || s.directory || s.path}
                    skillPath={s.path}
                    mode="dialog"
                    onClose={() => setIntegrationFor(null)}
                  />
                )}
                {integrationFor === s.path && !sourceSkill && (
                  <p className="gi-muted">技能进入可用清单后才能整理接入说明。</p>
                )}

                {running && generating && (
                  <div className="gi-progress" role="status" aria-live="polite">
                    <UiIcon icon={SemIcons.loading} size="sm" className="gi-spin" />
                    <span className="gi-progress-stage">{generating.stage ? STAGE_LABEL[generating.stage] : '正在生成预设草稿'}</span>
                    <span className="gi-progress-time">已用 {formatElapsed(elapsedMs)}</span>
                    {generating.mode === 'job'
                      ? <button type="button" className="wf-secondary sm" disabled={generating.cancelling} onClick={onCancel}>{generating.cancelling ? '正在取消…' : '取消'}</button>
                      : <span className="gi-muted">通常 30–120 秒，生成中不能取消</span>}
                  </div>
                )}

                {failed && (
                  <NoticeBanner tone="error" title={failed.problems.length ? '模型给出的预设没有通过校验，没有保存' : failed.message}
                    body={failed.problems.length > 0 && (
                      <ul>{groupProblems(failed.problems).map((p, i) => <li key={i}>{problemLabel(p) && <em>{problemLabel(p)}：</em>}{p.message}</li>)}</ul>
                    )} />
                )}
              </li>
            )
          })}
        </ul>
      </section>

      <details className="gi-details">
        <summary>脚本与命令<span>{report.scripts.length + commands}</span></summary>
        <h5>脚本文件与 npm scripts</h5>
        {report.scripts.length === 0 ? <p className="gi-muted">没有脚本</p> : (
          <ul className="gi-rows">{report.scripts.map((sc, i) => <li key={i}><code>{sc.path}{sc.name ? ` · ${sc.name}` : ''}</code><span>{sc.reason}</span></li>)}</ul>
        )}
        <h5>SKILL.md 要求运行的命令</h5>
        {commands === 0 ? <p className="gi-muted">没有</p> : (
          <ul className="gi-rows">{report.instructedCommands.map((c, i) => <li key={i}><code>{c.command}</code><span>{c.skillPath}</span></li>)}</ul>
        )}
      </details>

      <details className="gi-details">
        <summary>依赖与许可证</summary>
        <dl className="gi-kv">
          <dt>许可证</dt><dd>{license === 'unknown' ? '未识别' : license}{report.license.files.length ? `（${report.license.files.join('、')}）` : ''}</dd>
          <dt>声明的依赖</dt><dd>{Object.keys(report.dependencies.declared).length} 项</dd>
          <dt>Remotion 包</dt><dd>{Object.entries(report.dependencies.remotionPackages).map(([k, v]) => `${k}@${v}`).join('、') || '无'}</dd>
          <dt>用到但没声明</dt><dd>{report.dependencies.undeclared.join('、') || '无'}</dd>
          <dt>解析不了的引用</dt><dd>{report.summary.unresolvedImports} 处</dd>
        </dl>
        <p className="gi-muted">依赖是按 import 语句静态提取的，可能有出入。</p>
      </details>
    </div>
  )
}

/** 描述默认两行；长描述可展开看全文（第九轮 N-FE-C：原来截断后看不到完整用途） */
function SkillDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 120
  return (
    <>
      <p data-expanded={open || undefined} title={long && !open ? text : undefined}>{text}</p>
      {long && <button type="button" className="gi-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? '收起' : '展开全文'}</button>}
    </>
  )
}
