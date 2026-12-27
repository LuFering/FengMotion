import { useState } from 'react'
import { studioHttpApi } from '@/api'
import { resolveHarnessBrand } from '@/features/harness/model/harnesses'
import { projectPath } from '../services/projectTasks'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { formatTenths } from '@/shared/lib/time'
import { canApplyTask, canCancelTask, projectTaskState, projectTaskTitle, roleFor, roleTitle, type CrewRole, type ProjectBotTask } from '../model/projectTasks'
import { MemberPortrait } from './BotParts'
import { useCrew, useCrewAction, type Crew } from './crewContext'
import '../styles/crew.css'

export function CrewFace({ role }: { role: CrewRole }) {
  return <MemberPortrait portrait={role} icon="bot" tone={0} size={24} />
}

export function CrewCard({ task, crew }: { task: ProjectBotTask; crew: Crew }) {
  const [images, setImages] = useState<{ frame: number; jpeg: string }[]>([])
  const status = projectTaskState(task)
  const { pending, run, error } = useCrewAction()
  const waiting = task.state === 'awaiting_info' && !task.answered && !task.targetFile && !task.targetFiles
  const disabled = pending || !!crew.error
  return <section className="bt-crew-card" aria-label={projectTaskTitle(task)}>
    <div className="bt-crew-line">
      <CrewFace role={roleFor(task)} />
      <strong>{task.botName ?? projectTaskTitle(task)}</strong>
      <span className="bt-crew-state" role="status"><i className="fm-dot" data-s={status.s} />{status.label}</span>
    </div>
    <p>{task.summary}</p>
    {task.helper && <small>辅助技能 · {task.helper.name} · v{task.helper.revision}</small>}
    {task.helperAdvice && <details><summary>查看技能建议</summary><p>{task.helperAdvice}</p>
      {crew.append && <Button size="xs" variant="outline" onClick={() => crew.append?.(task.helperAdvice!)}>放入草稿</Button>}
    </details>}
    {task.track && <small>{task.track} {task.maxChars && ' · 每行 ' + task.maxChars + ' 字'}</small>}
    {task.copy && <details><summary>阅读稿件</summary><p>{task.copy}</p></details>}
    {!!task.diff?.length && <details><summary>对照断行</summary>{task.diff.map((d, i) =>
      <div key={i} className="bt-crew-diff">
        <Button size="xs" variant="ghost" disabled={!crew.seek} onClick={() => crew.seek?.(d.time)}>{formatTenths(d.time)}</Button>
        <span>{d.before}</span><strong>{d.after}</strong>
      </div>)}</details>}
    {!!task.changedFiles?.length && <details><summary>{task.changedFiles.length} 个文件</summary>{task.changedFiles.map(f => <p key={f}>{f}</p>)}</details>}
    {task.captionWarning && <small>{task.captionWarning}</small>}
    {images.length > 0 && <div className="bt-crew-images">{images.map(image =>
      <img key={image.frame} src={'data:image/jpeg;base64,' + image.jpeg} alt={'试渲第 ' + image.frame + ' 帧'} />)}</div>}
    {!!task.previewCount && !images.length && <Button size="xs" variant="outline" disabled={pending}
      onClick={() => void run(async () => setImages(await studioHttpApi().http.get(projectPath(task.projectId) + '/' + encodeURIComponent(task.taskId) + '/previews')))}>查看试渲画面</Button>}
    {!!task.frames?.length && <small>试渲帧 {task.frames.join('、')}</small>}
    <div className="bt-crew-actions">
      {task.pins?.map((pin, pinIndex) => <div key={pinIndex} className="bt-crew-actions">
        {crew.seek && <Button size="xs" variant="outline" onClick={() => crew.seek?.(pin.time)}>{formatTenths(pin.time)} · {pin.label}</Button>}
        {pin.track && <small>{pin.track}</small>}
        {pin.kind === 'subtitle' && pin.track && !task.advisory && task.state !== 'delivered' && <Button size="xs" variant="outline" disabled={disabled}
          onClick={() => void run(() => crew.dispatch({ botId: 'subtitle', selection: { reviewTaskId: task.taskId, pinIndex, atSeconds: pin.time } }))}>派小字精排</Button>}
        {crew.append && <Button size="xs" variant="ghost" onClick={() => crew.append?.('请复核并修复 ' + formatTenths(pin.time) + ' 至 ' + formatTenths(pin.end) + ' 的' + pin.label + '问题，修复后再请白白复验。')}>交给主创修复</Button>}
      </div>)}
      {waiting && task.choices?.map(choice => <Button key={choice} type="button" size="xs" variant="outline" disabled={disabled}
        onClick={() => void run(() => crew.dispatch({ botId: task.botId, previousTaskId: task.taskId, answer: choice }))}>
        {task.field === 'maxChars' ? '每行 ' + choice + ' 字' : choice}</Button>)}
      {canCancelTask(task) && <Button type="button" size="xs" variant="outline" disabled={disabled} onClick={() => void run(() => crew.change(task, 'cancel'))}>停止</Button>}
      {canApplyTask(task) && <Button type="button" size="xs" disabled={disabled} onClick={() => void run(() => crew.change(task, 'apply'))}>采用到工作稿</Button>}
      {task.copy && crew.append && <Button size="xs" variant="outline" onClick={() => crew.append?.(task.copy!)}>放入草稿</Button>}
    </div>
    {error && <p role="alert">{error}</p>}
  </section>
}

export function RoundCrew({ messageId, sessionId }: { messageId: string; sessionId?: string }) {
  const crew = useCrew()
  return crew?.items.filter(t => t.sessionId === sessionId && t.userMessageId === messageId)
    .map(task => <CrewCard key={task.taskId} task={task} crew={crew} />) ?? null
}

export function CrewWorkshop({ crew }: { crew: Crew }) {
  const [name, setName] = useState('')
  const [role, setRole] = useState<CrewRole>('script')
  const [instruction, setInstruction] = useState('')
  const [harness, setHarness] = useState('')
  const [model, setModel] = useState('')
  const [saved, setSaved] = useState('')
  const { pending, run, error } = useCrewAction()
  const text = role === 'script' || role === 'polish'
  if (!crew.roster) return null
  return <details className="bt-crew-form">
    <summary>自定义轨道成员</summary>
    <Input aria-label="成员名称" placeholder="成员名称" maxLength={32} value={name} onChange={e => setName(e.target.value)} />
    <MenuSelect field label="专长" ariaLabel="专长" value={role} onChange={value => setRole(value as CrewRole)}
      options={crew.roster.members.filter(m => m.role === m.botId).map(m => ({ value: m.role, label: m.name + ' · ' + roleTitle(m.role) }))} />
    {text && <Textarea aria-label="创作偏好" placeholder="如保留品牌术语，口播用短句" maxLength={600} value={instruction} onChange={e => setInstruction(e.target.value)} />}
    {(text || role === 'subtitle') && <>
      <MenuSelect field label="模型引擎" ariaLabel="模型引擎" value={harness || 'inherit'} onChange={value => setHarness(value === 'inherit' ? '' : value)}
        options={['inherit', 'codex', 'claude', 'opencode', 'dsh-sdk'].map(value => ({ value, label: value === 'inherit' ? '跟随工作台' : resolveHarnessBrand(value).name }))} />
      {harness && <Input aria-label="模型名称" placeholder="模型名称（留空用默认）" value={model} onChange={e => setModel(e.target.value)} />}
    </>}
    <Button type="button" size="xs" disabled={!name.trim() || pending} onClick={() => void run(async () => {
      const custom = text || role === 'subtitle'
      await crew.define({ name, role, instruction: text ? instruction : '', harness: custom && harness || undefined, model: custom && harness && model || undefined })
      setSaved(name)
      setName('')
    })}>添加到项目</Button>
    {saved && <p role="status">{saved} 已可在轨头指派</p>}
    {error && <p role="alert">{error}</p>}
  </details>
}

export function CrewMention({ draft, change }: { draft: string; change: (text: string) => void }) {
  const crew = useCrew()
  const match = draft.match(/@([^@\s]{0,32})$/u)
  if (!match || !crew?.roster) return null
  return <div className="bt-crew-actions" aria-label="选择委托成员">{crew.roster.members.filter(m => m.name.startsWith(match[1])).map(m =>
    <Button size="xs" variant="ghost" key={m.botId} onClick={() => change(draft.slice(0, match.index) + '@' + m.name + ' ')}>
      <CrewFace role={m.role} />{m.name}</Button>)}</div>
}
