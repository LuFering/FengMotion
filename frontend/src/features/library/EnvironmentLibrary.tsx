import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import {
  attachSource, deleteSource, environmentKindLabel, listSources, parseIncludePaths, probeSource, registerSource,
  updateSource, type EnvironmentSource, type ProjectEnvironmentProbe,
} from '@/api/projectEnvironments'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { statusOf } from '@/shared/lib/status'
import { errorMessage } from '@/shared/lib/errorMessage'
import { toast } from '@/shared/lib/toast'
import type { ViewId } from '@/shared/navigation/views'
import { LibraryHeaderTabs } from './LibraryHeaderTabs'
import './environment-library.css'

type Project = { id: string; name: string }
type Props = { project?: Project | null; projects: Project[]; onSwitch: (view: ViewId) => void; onBack: () => void }
type Editor = { item?: EnvironmentSource; remove?: boolean }

function SourceEditor({ item, remove, close }: Editor & { close: (reload?: boolean) => void }) {
  const [path, setPath] = useState('')
  const [probe, setProbe] = useState<ProjectEnvironmentProbe>()
  const [name, setName] = useState(item?.name ?? '')
  const [url, setUrl] = useState(item?.defaultLiveUrl ?? '')
  const [includes, setIncludes] = useState(item?.defaultIncludePaths.join(', ') ?? '')
  const [limit, setLimit] = useState(String(item?.defaultMaxFiles ?? 60))
  const [note, setNote] = useState(item?.note ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const http = studioHttpApi().http
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      if (remove && item) await deleteSource(http, item.sourceId)
      else if (!probe && !item) {
        const result = await probeSource(http, path.trim())
        setProbe(result)
        setName(result.suggestedName)
        return
      } else {
        const defaults = { name, defaultLiveUrl: url, note, defaultIncludePaths: parseIncludePaths(includes), defaultMaxFiles: Number(limit) }
        if (item) await updateSource(http, item.sourceId, defaults)
        else await registerSource(http, path.trim(), defaults)
      }
      toast(remove ? '已撤销来源授权，项目快照已保留' : item ? '已更新环境源' : '已保存到环境源库')
      close(true)
    } catch (e) { setError(errorMessage(e, '环境源操作失败')) }
    finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value && !busy) close() }}>
    <DialogContent className="env-editor">
      <DialogHeader>
        <DialogTitle>{remove ? '移除「' + item?.name + '」？' : item ? '编辑环境源' : '新增环境源'}</DialogTitle>
        <DialogDescription>{remove ? '将撤销 ' + item?.attachedProjectIds.length + ' 个项目对原件的查询、刷新与抓拍权限。已保存的项目快照会保留。'
          : item ? '修改仅用于后续挂载。更换目录需要重新授权。' : '仅在本机保存授权。项目和析境只能通过来源编号复用。'}</DialogDescription>
      </DialogHeader>
      {!remove && (!item && !probe ? <label>本机目录或文件
        <span className="env-inline">
          <Input type="text" autoComplete="off" spellCheck={false} value={path} onChange={e => setPath(e.target.value)} placeholder="粘贴本机路径，仅录入时可见" />
          {window.fengmotion?.pickDirectory && <Button variant="outline" onClick={async () => {
            try { const value = await window.fengmotion?.pickDirectory?.(); if (value) setPath(value) }
            catch { setError('未能选择目录') }
          }}>选择目录</Button>}
        </span>
      </label> : <>
        <div className="env-origin"><UiIcon icon={SemIcons.folderOpen} size="sm" />{item?.displaySource ?? probe?.displaySource}
          {probe && <small>{environmentKindLabel(probe.detectedKind)} · 预计 {probe.estimatedFiles} 文件 / {probe.estimatedAssets} 资产</small>}
        </div>
        <label>名称<Input value={name} maxLength={60} onChange={e => setName(e.target.value)} /></label>
        <label>默认预览地址<Input value={url} placeholder="可选，仅支持本机回环地址" onChange={e => setUrl(e.target.value)} /></label>
        <div className="env-options">
          <label>重点子路径<Input value={includes} placeholder="可选，用逗号分隔" onChange={e => setIncludes(e.target.value)} /></label>
          <label>文件上限<Input type="number" min={10} max={120} value={limit} onChange={e => setLimit(e.target.value)} /></label>
        </div>
        <label>备注<Input value={note} maxLength={800} onChange={e => setNote(e.target.value)} placeholder="可选，记录展示重点" /></label>
      </>)}
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button variant="ghost" disabled={busy} onClick={() => close()}>取消</Button>
        <Button disabled={busy || (!remove && (item || probe ? !name.trim() || !Number.isInteger(+limit) || +limit < 10 || +limit > 120 : !path.trim()))}
          onClick={() => void submit()}>{busy ? '处理中…' : remove ? '确认移除' : item ? '保存修改' : probe ? '授权并入库' : '探测目录'}</Button>
      </footer>
    </DialogContent>
  </Dialog>
}

export default function EnvironmentLibrary({ project, projects, onSwitch, onBack }: Props) {
  const [items, setItems] = useState<EnvironmentSource[]>()
  const [error, setError] = useState('')
  const [editor, edit] = useState<Editor>()
  const [busy, setBusy] = useState('')
  const [revision, reload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void listSources(studioHttpApi().http, controller.signal).then(data => {
      if (!controller.signal.aborted) { setItems(data.items); setError('') }
    }, e => { if (!controller.signal.aborted) setError(errorMessage(e, '读取环境源失败')) })
    return () => controller.abort()
  }, [revision])
  const mount = async (id: string) => {
    if (!project) return
    setBusy(id)
    try {
      await attachSource(studioHttpApi().http, project.id, id)
      toast('已挂载到「' + project.name + '」')
      reload(n => n + 1)
    } catch (e) { toast(errorMessage(e, '挂载失败')) }
    finally { setBusy('') }
  }
  return <div className="env-library">
    <LibraryHeaderTabs active="environments" onSwitch={onSwitch} onBack={onBack}
      importAction={{ label: '新增环境源', onClick: () => edit({}) }} />
    <section className="env-sources" aria-label="环境源库">
      <p>一次授权，多个项目复用。每个项目单独保存快照，刷新不会改动原件。</p>
      {error ? <p role="alert">{error} <Button variant="outline" onClick={() => reload(n => n + 1)}>重试</Button></p>
        : !items ? <p>正在读取来源…</p> : !items.length ? <div className="env-empty">
          <UiIcon icon={SemIcons.layers} size="lg" /><h2>添加第一个环境源</h2>
          <p>授权产品源码、设计资料或场景目录，下次制作时直接挂载。</p>
          <Button variant="outline" onClick={() => edit({})}>选择本机来源</Button>
        </div> : <div className="env-grid">{items.map(item => {
          const attached = project && item.attachedProjectIds.includes(project.id)
          return <article key={item.sourceId}>
            <header><UiIcon icon={SemIcons.folderOpen} size="md" /><h2>{item.name}</h2>
              <small><i className="fm-dot" data-s={statusOf(item.available ? 'done' : 'waiting').s} />{item.available ? '可用' : '源缺失'}</small>
            </header>
            <p>{environmentKindLabel(item.kind === 'auto' ? item.detectedKind : item.kind)} · {item.displaySource}</p>
            {item.defaultLiveUrl && <code>{item.defaultLiveUrl}</code>}
            {item.note && <p>{item.note}</p>}
            <div className="env-badges">{item.attachedProjectIds.length ? item.attachedProjectIds.map(id =>
              <span key={id}>{projects.find(p => p.id === id)?.name ?? '已挂载项目'}</span>) : '尚未挂载到项目'}</div>
            <footer>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => edit({ item })}>编辑</Button>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => edit({ item, remove: true })}>移除</Button>
              {project && <Button variant="outline" size="sm" disabled={!!busy || !item.available || !!attached}
                onClick={() => void mount(item.sourceId)}>{attached ? '当前项目已挂载' : busy === item.sourceId ? '正在挂载…' : '挂载到当前项目'}</Button>}
            </footer>
          </article>
        })}</div>}
    </section>
    {editor && <SourceEditor {...editor} close={changed => { edit(undefined); if (changed) reload(n => n + 1) }} />}
  </div>
}
