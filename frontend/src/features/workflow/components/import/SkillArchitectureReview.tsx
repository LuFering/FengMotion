import { skillSignal } from './skillSignals'
import { PRODUCTION_NAMES } from '../../model/production'
import { useEffect, useEffectEvent, useState } from 'react'
import {
  checkSkillIntegration, EXECUTION_LABEL, generateSkillIntegration, getSkillIntegration, INPUT_KIND_LABEL,
  prepareSkillIntegration, REQUIREMENT_KIND_LABEL, saveSkillIntegration, type SkillIntegration,
} from '@/api/skillIntegrations'
import type { AvailableSkill } from '@/api/skills'
import { architectOptions } from '@/features/bots/services/memberProfiles'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { errorMessage } from '@/shared/lib/errorMessage'
import { ProductionFace } from '../../model/productionMembers'
import { workflowGenerationIssue } from './skillIntegrationDraft'
import { SkillHelperMount } from './SkillHelperMount'

type ReviewState = { busy: boolean; dirty: boolean }

export function SkillArchitectureReview({ skill, projects, onState, onCreateWorkflow, onSkillsChanged }: {
  skill: AvailableSkill
  projects: { id: string; name: string }[]
  onState: (state: ReviewState) => void
  onCreateWorkflow: (skill: AvailableSkill, integration: SkillIntegration, enter?: boolean) => Promise<void>
  onSkillsChanged?: () => void
}) {
  const [fact, setFact] = useState<SkillIntegration>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [feedback, setFeedback] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [json, setJson] = useState<string | null>(null)
  const dirty = !!feedback.trim() || Object.keys(answers).length > 0 || json !== null

  const act = async (kind: 'read' | 'analyse' | 'refine' | 'save' | 'check' | 'open', current = fact) => {
    if (busy) return
    setBusy(true)
    setError('')
    const task = current && kind !== 'read' && kind !== 'open' ? skillSignal('review:' + skill.id) : null
    try {
      if (kind === 'read') { setFact(await getSkillIntegration(skill.id)); return }
      if (!current) return
      if (kind === 'open') { await onCreateWorkflow(skill, current, true); return }
      task?.send('running', kind === 'check' ? '正在检查技能条件' : kind === 'save' ? '正在保存接入说明' : '正在解读技能')
      let result: SkillIntegration
      const { engine, feedback: preferences } = architectOptions()
      const expectedRevision = current.revision
      if (kind === 'analyse') result = await generateSkillIntegration(skill.id, expectedRevision, engine, preferences)
      else if (kind === 'check') result = await checkSkillIntegration(skill.id, { expectedRevision })
      else {
        const reply = (current.spec.questions ?? []).flatMap(q => answers[q.id] ? [q.label + '\n选择「' + answers[q.id] + '」'] : [])
        const draft = kind === 'save'
          ? await saveSkillIntegration(skill.id, { expectedRevision, spec: JSON.parse(json ?? '') })
          : await prepareSkillIntegration(skill.id, { expectedRevision, engine, feedback: [preferences, ...reply, feedback.trim()].filter(Boolean).join('\n') })
        setFact(draft)
        if (kind === 'save') setJson(null)
        else { setAnswers({}); setFeedback('') }
        task?.send('running', '正在检查技能条件')
        result = await checkSkillIntegration(skill.id, { expectedRevision: draft.revision })
      }
      setFact(result)
      if (!result.spec.questions?.length && !workflowGenerationIssue(result)) {
        task?.send('running', '正在创建工作流')
        await onCreateWorkflow(skill, result)
      }
      if (result.spec.questions?.length) task?.send('waiting', '技能解读需要补充信息')
      else task?.send('done', '技能解读已完成')
      onSkillsChanged?.()
    } catch (cause) {
      task?.fail(cause, '技能审阅未完成')
      setError(errorMessage(cause, '析木暂时没有完成审阅。原资料已保留，可重新读取。'))
    } finally { setBusy(false) }
  }

  const analyseNew = useEffectEvent((result: SkillIntegration) => act('analyse', result))
  useEffect(() => {
    let live = true
    void getSkillIntegration(skill.id).then(result => { if (live) {
      setFact(result)
      if (!result.revision) void analyseNew(result)
    } })
      .catch(cause => { if (live) setError(errorMessage(cause, '暂时读不到这项技能。')) })
    return () => { live = false }
  }, [skill.id])
  useEffect(() => { onState({ busy, dirty }); return () => onState({ busy: false, dirty: false }) }, [busy, dirty, onState])

  if (!fact) return error ? <NoticeBanner tone="error" title="读取失败" body={error} action={{ label: '重试', onClick: () => void act('read') }} />
    : <p className="gi-muted" role="status">正在读取包内说明…</p>

  const { spec } = fact
  const described = spec.steps.length > 0 || spec.purpose !== 'unknown'
  const questions = spec.questions ?? []
  const answered = questions.every(q => !!answers[q.id])
  const canUse = !dirty && !busy && fact.status === 'checked' && fact.executionReady && !questions.length
  const issue = spec.purpose === 'helper' ? null : workflowGenerationIssue(fact)
  return <section className="gi-architecture" aria-label={'析木解读 · ' + skill.name} aria-busy={busy}>
    <div className="gi-review-heading"><b>{spec.purpose === 'helper' ? '辅助技能' : spec.purpose === 'video' ? EXECUTION_LABEL[spec.execution] + '制片流程' : '待解读'}</b>
      {!described || !fact.revision ? <Button size="sm" disabled={busy || dirty} onClick={() => void act('analyse')}>{busy ? '正在解读…' : '解读并检查'}</Button>
        : <span className="gi-review-badge" data-ready={fact.executionReady}>{fact.executionReady ? '基础条件已核对' : '请核对制作条件'}</span>}
    </div>
    {spec.overview && <p>{spec.overview}</p>}
    {spec.steps.length > 0 && <ol className="gi-step-guide">{spec.steps.map(step => <li key={step.id}>
      <b>{step.title}</b>
      {step.recommendedBot && <span className="gi-review-member"><ProductionFace role={step.recommendedBot} />建议 {PRODUCTION_NAMES[step.recommendedBot]}</span>}
      {step.outputs.length > 0 && <small>{step.outputs.join(' · ')}</small>}
      {step.sourceRef && <small className="gi-muted">{step.sourceRef}</small>}
    </li>)}</ol>}
    {(spec.inputs.length > 0 || spec.requirements.length > 0) && <dl className="gi-kv">
      {spec.inputs.length > 0 && <><dt>准备素材</dt><dd>{spec.inputs.map(i => i.label + '（' + INPUT_KIND_LABEL[i.kind] + (i.required ? '，必需' : '，可选') + '）').join(' · ')}</dd></>}
      {spec.requirements.length > 0 && <><dt>外部条件</dt><dd>{spec.requirements.map(r => <div key={[r.kind, r.name, r.when].join('/')}>{REQUIREMENT_KIND_LABEL[r.kind]} · <code>{r.name}</code>{r.when && ' · ' + r.when}</div>)}</dd></>}
    </dl>}
    {questions.map(q => <fieldset key={q.id} className="gi-branches" disabled={busy}>
      <legend>{q.label}</legend>
      {q.options.map(option => <Button key={option} size="sm" type="button" variant={answers[q.id] === option ? 'default' : 'outline'} aria-pressed={answers[q.id] === option}
        onClick={() => setAnswers(prev => ({ ...prev, [q.id]: option }))}>{option}</Button>)}
      <small className="gi-muted">{q.sourceRef}</small>
    </fieldset>)}
    {fact.revision > 0 && <div className="gi-review-actions">
      <Textarea rows={2} aria-label="补充给析木" value={feedback} onChange={e => setFeedback(e.target.value)} maxLength={1500} disabled={busy || json !== null} placeholder="告诉析木你想保留或调整的做法" />
      <Button size="sm" variant="outline" disabled={busy || !answered || (!questions.length && !feedback.trim()) || json !== null} onClick={() => void act('refine')}>{busy ? '正在处理…' : '确认并重新解读'}</Button>
      {(feedback || Object.keys(answers).length > 0) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setFeedback(''); setAnswers({}) }}>清除补充</Button>}
    </div>}
    {error && <NoticeBanner tone="error" title="这次审阅未完成" body={error} action={{ label: '重新读取', onClick: () => void act('read') }} />}
    {fact.status === 'checked' && fact.checks.some(check => check.status === 'missing') && <NoticeBanner tone="warn" title="还有条件待解决"
      body={<ul>{fact.checks.filter(c => c.status === 'missing').map(c => <li key={c.id}>{c.message}</li>)}</ul>} />}
    <div className="gi-review-actions">
      {canUse && spec.purpose === 'video' && !issue && <Button size="sm" onClick={() => void act('open')}>打开工作流</Button>}
      {spec.purpose === 'helper' && fact.executionReady && <SkillHelperMount skill={skill} integration={fact} projects={projects} disabled={!canUse} onChanged={onSkillsChanged} />}
      {fact.revision > 0 && !fact.executionReady && <Button size="sm" variant="outline" disabled={busy || dirty} onClick={() => void act('check')}>重新检查条件</Button>}
      <span className="gi-muted">此卡核对来源和基础条件，尚未试跑。</span>
    </div>
    <Button size="sm" variant="ghost" aria-expanded={advanced} disabled={busy || json !== null} onClick={() => setAdvanced(!advanced)}>查看 / 编辑高级契约 JSON</Button>
    {advanced && <div className="gi-json-editor">
      <Textarea className="gi-mono" aria-label="高级契约 JSON" rows={10} disabled={busy} value={json ?? JSON.stringify(spec, null, 2)} onChange={e => setJson(e.target.value)} />
      <div className="gi-review-actions">
        <Button size="sm" disabled={busy || json === null || !!feedback.trim() || !!Object.keys(answers).length} onClick={() => void act('save')}>保存并检查</Button>
        <Button size="sm" variant="ghost" disabled={busy || json === null} onClick={() => setJson(null)}>放弃 JSON 修改</Button>
      </div>
    </div>}
  </section>
}
