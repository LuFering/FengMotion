import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { environmentKindLabel, listProjectEnvironments, type ProjectEnvironmentItem } from '@/api/projectEnvironments'
import { useCrew } from '@/features/bots/components/crewContext'
import { taskStatus, useProjectBots } from '@/features/bots/components/useProjectBots'
import { TrackCrew } from '@/features/bots/components/TrackCrew'
import { CrewPreflight, ParallelCrewCheck } from '@/features/bots/components/ProjectBotMenu'
import { projectTaskState, projectTaskTitle } from '@/features/bots/model/projectTasks'
import { identity } from '@/features/bots/model/team'
import { adoptedReference } from '@/features/bots/model/workbench'
import { useStoppingRunIds } from '@/features/bots/services/botRunner'
import { useProjectFilePreview } from '@/features/chat/components/FilePreviewContext'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { EnvironmentInjectDialog } from '../EnvironmentInjectDialog'
import { ARTIFACT_LIST_LIMIT } from '../../model/projectFiles'
import { useProjectFiles } from '../../hooks/rightpanel/useProjectFiles'
import type { WorkbenchConsoleProps } from './WorkbenchConsole'

export function ProjectBots({ projectId, onOpenBots, onReferenceAdoption }: Pick<WorkbenchConsoleProps,
  'projectId' | 'onOpenBots' | 'onReferenceAdoption'>) {
  const { tasks, bots, adopted, runs, adoptions, saveError } = useProjectBots(projectId)
  const crew = useCrew()
  const stopping = useStoppingRunIds()
  const [preview, setPreview] = useState<string>()
  const [mode, setMode] = useState<'full' | 'voice'>('full')
  const server = crew?.items.filter(t => t.projectId === projectId && ['running', 'waiting', 'failed'].includes(projectTaskState(t).s))
  return <section data-section="bots" tabIndex={-1}>
    <div className="wb-sheet-row">
      <h3><UiIcon icon={SemIcons.bot} size="sm" />Bot 协作</h3>
      {onOpenBots && <Button variant="ghost" size="xs" onClick={() => onOpenBots({ projectId, view: 'members' })}>管理 Bot 成员</Button>}
    </div>
    {crew?.error && <p role="alert">连接中断，正在重试 <Button size="xs" variant="ghost" onClick={crew.reload}>重新连接</Button></p>}
    {crew?.roster && <div className="bt-crew-actions">
      <TrackCrew role="review" name="出片前检查" label="审片与委托" />
      <ParallelCrewCheck />
    </div>}
    <CrewPreflight />
    {saveError && <p role="alert">{saveError}</p>}
    {server?.map(task => {
      const status = projectTaskState(task)
      return <Button key={task.taskId} variant="ghost" className="wb-sheet-file" disabled={!crew?.openMember}
        onClick={() => crew?.openMember?.(task.botId, task.taskId)}>
        <i className="fm-dot" data-s={status.s} /><span>{task.botName || projectTaskTitle(task)} · {status.label}
          <small>{task.question || task.summary || projectTaskTitle(task)}</small></span>
        <UiIcon icon={SemIcons.chevronRight} size="xs" />
      </Button>
    })}
    {tasks.filter(task => task.priority < 3).map(task => {
      const status = taskStatus(task, !!task.run && stopping.has(task.run.id))
      return <Button key={task.bot.id} variant="ghost" className="wb-sheet-file" disabled={!onOpenBots}
        onClick={() => onOpenBots?.({ projectId, botId: task.bot.id, view: 'chat' })}>
        <i className="fm-dot" data-s={status.s} /><span>{identity(task.bot).name} · {status.label}
          <small>{task.run?.userText || task.draft?.text}</small></span>
        <UiIcon icon={SemIcons.chevronRight} size="xs" />
      </Button>
    })}
    {onOpenBots && <Button variant="ghost" size="xs" onClick={() => onOpenBots({ projectId, view: 'members', assign: true })}>
      <UiIcon icon={SemIcons.plus} size="xs" />分配本机任务
    </Button>}
    {adopted.length > 0 && <h4>已采用稿件 · {adopted.length}</h4>}
    {adopted.map(item => {
      const expanded = preview === item.id
      const source = adoptedReference(projectId, item, bots, runs, adoptions)
      const voice = mode === 'voice' && source?.voice
      const body = voice || source?.text
      return <div key={item.id}>
        <Button variant="ghost" className="wb-sheet-file" disabled={!source} aria-expanded={expanded}
          onClick={() => { setPreview(expanded ? undefined : item.id); setMode('full') }}>
          <UiIcon icon={SemIcons.fileText} size="sm" />
          <span>{source?.title || item.heading}{!source && <small>本机原文已不可用</small>}</span>
          <UiIcon icon={expanded ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
        </Button>
        {expanded && source && <div className="wb-sheet-adoption">
          {source.voice && <SegmentedControl value={mode} onChange={setMode} ariaLabel="采用稿引用内容"
            options={[{ value: 'full', label: '全文' }, { value: 'voice', label: '仅口播' }]} />}
          <p tabIndex={0}>{body}</p>
          <Button size="xs" variant="outline" onClick={() =>
            onReferenceAdoption('【已采用 · ' + source.title + (voice ? ' · 仅口播' : '') + '】\n' + body, item.id, voice ? 'voice' : 'full')
          }>引用到对话</Button>
        </div>}
      </div>
    })}
  </section>
}

export function ProjectEnvironment({ projectId, onPick, onFiles, onReference }: {
  projectId: string; onPick: () => void; onFiles: () => void; onReference: (path: string) => void
}) {
  const [items, setItems] = useState<ProjectEnvironmentItem[] | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState(false)
  const openProjectFile = useProjectFilePreview()
  const { result, refresh } = useProjectFiles(projectId)
  useEffect(() => {
    if (open) return
    const controller = new AbortController()
    const { signal } = controller
    void listProjectEnvironments(studioHttpApi().http, projectId, signal).then(data => {
      if (!Array.isArray(data?.items)) throw new Error()
      if (!signal.aborted) setItems(data.items)
    }).catch(() => { if (!signal.aborted) setError(true) })
    return () => controller.abort()
  }, [projectId, attempt, open])
  return <section>
    <div className="wb-sheet-row">
      <h3><UiIcon icon={SemIcons.layers} size="sm" />项目环境</h3>
      <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>管理环境</Button>
    </div>
    <EnvironmentInjectDialog open={open} projectId={projectId} onOpenChange={next => {
      setOpen(next)
      if (!next) { setError(false); setItems(null); refresh() }
    }} />
    {error ? <p role="alert">环境读取失败 <Button size="xs" variant="outline" onClick={() => {
      setError(false); setAttempt(n => n + 1)
    }}>重试</Button></p> : !items ? <p role="status">正在读取环境…</p> : !items.length ? <p>尚未注入环境。</p>
      : items.map(env => <div key={env.id}>
        <h4>{env.name} · {environmentKindLabel(env.kind)} · {env.fileCount} 个文件</h4>
        <div className="wb-sheet-captures">
          {env.liveCaptures?.map(capture => {
            const path = 'public/' + capture.imageStaticPath
            return <div key={capture.id}>
              <HintTooltip label={'在文件中预览 · ' + capture.label} side="top">
                <Button type="button" variant="ghost" aria-label={'预览抓拍 ' + capture.label} onClick={() => openProjectFile?.(path)}>
                  <img loading="lazy" src={studioHttpApi().artifacts.contentUrl(projectId, path)} alt={capture.label} />
                </Button>
              </HintTooltip>
              <Button size="xs" variant="ghost" onClick={() => onReference(path)}>引用到对话</Button>
            </div>
          })}
        </div>
      </div>)}
    <h4>项目素材与文件</h4>
    <div className="wb-sheet-actions">
      <Button size="xs" variant="outline" onClick={onFiles}><UiIcon icon={SemIcons.folderOpen} size="xs" />
        {result && !result.error
          ? (result.items.length >= ARTIFACT_LIST_LIMIT ? '最近 ' : '') + result.items.length + ' 个文件'
          : '查看文件'}
      </Button>
      <Button size="xs" variant="ghost" onClick={onPick}>从资源库添加</Button>
    </div>
  </section>
}
