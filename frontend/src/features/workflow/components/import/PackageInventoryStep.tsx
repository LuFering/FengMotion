import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useState } from 'react'
import type { SkillPackage } from '@/api/skillPresets'
import type { AvailableSkill } from '@/api/skills'
import type { SkillIntegration } from '@/api/skillIntegrations'
import { Button } from '@/shared/ui/button'
import { formatBytes, packageLabel, shortSha } from './importDisplay'
import { SkillArchitectureReview } from './SkillArchitectureReview'
import { SourceEnginePicker } from '../SourceEnginePicker'

export function PackageInventoryStep({ pkg, availableSkills, skillListError, onRetrySkills, onCreateWorkflow, projects, onReviewState, onSkillsChanged }: {
  pkg: SkillPackage
  availableSkills: AvailableSkill[] | null
  skillListError: string
  onRetrySkills: () => void
  onCreateWorkflow: (skill: AvailableSkill, integration: SkillIntegration, enter?: boolean) => Promise<void>
  projects: { id: string; name: string }[]
  onReviewState: (state: { dirty: boolean; busy: boolean }) => void
  onSkillsChanged?: () => void
}) {
  const [selected, setSelected] = useState<string | null>(null)
  const [locked, setLocked] = useState(false)
  const reportState = useCallback((state: { dirty: boolean; busy: boolean }) => {
    setLocked(state.dirty || state.busy)
    onReviewState(state)
  }, [onReviewState])
  const report = pkg.report
  if (!report) return <p className="gi-muted">正在读取清点结果…</p>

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
        <div className="gi-review-heading"><h4>析木 · 技能架构师</h4><SourceEnginePicker disabled={locked} /></div>
        <p className="gi-muted">析木会先读包内说明，必要时把技能文档交给所选引擎整理。审阅期间不会执行包内脚本。</p>
        {report.skills.length === 0 && <p className="gi-muted">这个包里没有技能说明。</p>}
        {skillListError && <NoticeBanner tone="error" title="技能清单暂时读不到"
          action={{ label: '重试读取', onClick: onRetrySkills }} />}
        <ul className="gi-skills">
          {report.skills.map(s => {
            const skill = availableSkills?.find(item => item.packageId === pkg.id && item.skillPath === s.path)
            const open = selected === skill?.id
            return <li key={s.path} className="gi-skill">
              <div className="gi-skill-main">
                <div className="gi-skill-copy"><b>{s.name || s.directory || s.path}</b><code>{s.path}</code>
                  {s.description && <SkillDescription text={s.description} />}
                  {s.frontmatterError && <p className="gi-bad-text">技能说明开头有格式问题。</p>}
                </div>
                {skill?.enabled ? <Button size="sm" variant={open ? 'outline' : 'default'} disabled={locked} aria-expanded={open}
                  onClick={() => setSelected(open ? null : skill.id)}>{open ? '收起解读' : '请析木解读'}</Button>
                  : <span className="gi-muted">{skill ? '技能已停用' : '正在核对技能清单'}</span>}
              </div>
              {open && skill && <SkillArchitectureReview key={skill.id} skill={skill} onCreateWorkflow={onCreateWorkflow} projects={projects}
                onState={reportState} onSkillsChanged={onSkillsChanged} />}
            </li>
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
