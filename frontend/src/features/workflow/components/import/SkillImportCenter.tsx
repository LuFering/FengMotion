import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { SkillPackage } from '@/api/skillPresets'
import { refreshSkills } from '@/features/skills/model/skillChoice'
import { Button } from '@/shared/ui/button'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { errorMessage } from '@/shared/lib/errorMessage'
import type { WorkflowDef } from '../../model/workflowTypes'
import { ImportAddressStep } from './ImportAddressStep'
import { packageLabel, shortSha } from './importDisplay'

type PackageStatus = { checked: number; total: number; mounted: number }
export function SkillImportCenter({ workflows, revision, onOpen, onImported }: {
  workflows: WorkflowDef[]; revision: number; onOpen: (packageId?: string) => void; onImported: () => void
}) {
  const [packages, setPackages] = useState<SkillPackage[]>()
  const [status, setStatus] = useState<Record<string, PackageStatus>>()
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    const api = studioHttpApi()
    void Promise.allSettled([api.skillPresets.listSkillPackages(), api.http.get<Record<string, PackageStatus>>('/production/skills')]).then(([list, summary]) => {
      if (!live) return
      if (list.status === 'fulfilled') setPackages(list.value)
      setStatus(summary.status === 'fulfilled' ? summary.value : undefined)
      setError(list.status === 'rejected' ? errorMessage(list.reason, '暂时读不到技能包') : summary.status === 'rejected' ? '无法核对技能条件与挂载情况' : '')
    })
    return () => { live = false }
  }, [attempt, revision])
  return <section className="production-import">
    <ImportAddressStep onImported={({ skillPackage }) => { void refreshSkills(); onImported(); onOpen(skillPackage.id) }} />
    <div>
      <div className="production-import-heading"><h2>已导入的技能包</h2><Button size="sm" variant="ghost" onClick={() => onOpen()}>管理技能包和历史预设</Button></div>
      {error && <NoticeBanner tone="warn" title={error} action={{ label: '重试', onClick: () => setAttempt(n => n + 1) }} />}
      {!packages && !error && <LoadingState label="正在核对技能包" variant="list" rows={2} />}
      {packages?.length === 0 && <p className="production-empty">导入后可在这里查看条件、制作步骤和已挂载的成员。</p>}
      <div>{packages?.map(pkg => {
        const summary = status?.[pkg.id]
        const ready = summary && summary.total > 0 && summary.checked === summary.total
        return <article key={pkg.id} className="production-package">
          <b>{packageLabel(pkg)}</b><small>{pkg.owner}/{pkg.repo} · {shortSha(pkg.commitSha)}</small>
          <span><i className="fm-dot" data-s={ready ? 'done' : 'waiting'} /> {summary ? summary.total ? '条件已核对 ' + summary.checked + ' / ' + summary.total : '尚无技能说明' : '条件待核对'}</span>
          <span>{workflows.filter(w => w.sourceSkillMeta?.packageId === pkg.id).length} 条工作流 · {summary ? summary.mounted + ' 位成员已挂载' : '挂载情况待核对'}</span>
          <Button variant="outline" size="sm" onClick={() => onOpen(pkg.id)}>查看析木解读</Button>
        </article>
      })}</div>
    </div>
  </section>
}
