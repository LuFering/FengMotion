import { errorMessage } from '@/shared/lib/errorMessage'
import { useEffect, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { studioHttpApi } from '@/api'
import type { ProjectSummary } from '@/api/contracts'
import { useProjects } from '@/features/project/hooks/useProjects'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { Button } from '@/shared/ui/button'

/** 只改变本地待应用的项目；持久保存由显式应用动作负责。 */
export function WorkflowProjectPicker({ projectId, disabled, onChange }: {
  projectId: string | null
  disabled: boolean
  onChange: (projectId: string | null) => void
}) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const known = useProjects()
  useEffect(() => {
    let alive = true
    void (async () => {
      const all: ProjectSummary[] = []
      let cursor: string | undefined
      const seen = new Set<string>()
      do {
        const page = await studioHttpApi().projects.list({ limit: 200, cursor })
        all.push(...page.items.filter((project) => !project.planned && project.demo !== true))
        cursor = page.nextCursor ?? undefined
        if (cursor && seen.has(cursor)) throw new Error('项目列表分页异常，请重试。')
        if (cursor) seen.add(cursor)
      } while (cursor)
      if (alive) { setProjects(all); setError('') }
    })().catch((failure: unknown) => { if (alive) setError(errorMessage(failure, '项目读取失败，请重试。')) })
    return () => { alive = false }
  }, [attempt])
  const list = projects ?? known.list.filter((project) => !project.planned)
  const missing = projectId && !list.some((project) => project.id === projectId)
  return <div className="wfe-project-picker">
    <MenuSelect label="" ariaLabel="选择应用项目" value={projectId ?? ''} disabled={disabled || projects === null || !!error}
      placeholder={error ? '项目读取失败' : projects === null ? '读取项目…' : '选择项目'}
      icon={<UiIcon icon={SemIcons.folder} size="sm" />}
      options={[
        { value: '', label: '选择项目', disabled: true },
        ...(missing ? [{ value: projectId, label: '当前项目（不在列表中）', disabled: true }] : []),
        ...list.map((project) => ({ value: project.id, label: project.name })),
      ]}
      onChange={(id) => onChange(id || null)} />
    {error && <Button variant="ghost" size="sm" title={error} onClick={() => { setError(''); setProjects(null); setAttempt((value) => value + 1) }}>重读项目</Button>}
  </div>
}
