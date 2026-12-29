import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useEffect, useMemo, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { ProjectArtifact } from '@/api/artifacts'
import { FileKindIcon } from '@/features/chat/components/FileKindIcon'
import { MarkdownText } from '@/features/chat/components/MarkdownText'
import { sessionTimeLabel } from '@/features/chat/model/sessionDisplay'
import { formatBytes } from '@/features/workflow/model/sourceSkillWorkflow'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { SemIcons, UiIcon, type IconSource } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useProjectFiles } from '../../hooks/rightpanel/useProjectFiles'
import { ARTIFACT_LIST_LIMIT, fileFilters, filterProjectFiles, previewKind, readPreviewText, resolveProjectFilePath, type FileFilter } from '../../model/projectFiles'
import { HistoryLoading } from '../ConsoleChrome'

function IconAction({ label, icon, onClick, disabled }: {
  label: string; icon: IconSource; onClick: () => void; disabled?: boolean
}) {
  return <HintTooltip label={label} side="top">
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} onClick={onClick}>
      <UiIcon icon={icon} size="sm" />
    </Button>
  </HintTooltip>
}

function TextPreview({ projectId, url, markdown }: { projectId: string; url: string; markdown: boolean }) {
  const [mode, setMode] = useState<'preview' | 'raw'>('preview')
  const [result, setResult] = useState<Awaited<ReturnType<typeof readPreviewText>> | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void fetch(url, { signal, cache: 'no-store', credentials: studioHttpApi().http.config.credentials }).then(readPreviewText).then(data => {
      if (!signal.aborted) setResult(data)
    }).catch(() => { if (!signal.aborted) setError(true) })
    return () => controller.abort()
  }, [url, attempt])
  if (error) return <NoticeBanner tone="error" title="无法读取文件内容" body="请重试，或下载文件查看。"
    action={{ label: '重试', onClick: () => { setError(false); setAttempt(n => n + 1) } }} />
  if (!result) return <HistoryLoading label="正在读取文件" />
  return <>
    {markdown && <SegmentedControl ariaLabel="文稿视图" value={mode} onChange={setMode} className="wb-file-mode"
      options={[{ value: 'preview', label: '预览' }, { value: 'raw', label: '原文' }]} />}
    {result.truncated && <p className="wb-file-limit" role="status">仅预览前 512 KB，内容已截断。下载可查看全文。</p>}
    {!result.text ? <EmptyState title="文件内容为空" /> : markdown && mode === 'preview'
      ? <MarkdownText className="wb-file-markdown" projectId={projectId} text={result.text} />
      : <NumberedText text={result.text} />}
  </>
}

/** 行号整列渲染，避免为长源码的每一行创建一个节点。 */
function NumberedText({ text }: { text: string }) {
  const numbers = useMemo(() => Array.from({ length: text.split(/\r\n?|\n/).length }, (_, i) => i + 1).join('\n'), [text])
  return <pre className="wb-file-code" tabIndex={0}><span aria-hidden="true">{numbers}</span><code>{text}</code></pre>
}

function FilePreview({ projectId, file, onBack, onReference }: {
  projectId: string; file: ProjectArtifact; onBack: () => void; onReference: (path: string) => void
}) {
  const [dimensions, setDimensions] = useState('')
  const [failed, setFailed] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const url = studioHttpApi().artifacts.contentUrl(projectId, file.path)
  const kind = previewKind(file)
  const download = async () => {
    setDownloading(true)
    try {
      // 桌面端的内容地址与前端可能不同源，直接挂 download 会变成打开文件。
      const response = await fetch(url, { cache: 'no-store', credentials: studioHttpApi().http.config.credentials })
      if (!response.ok) throw new Error()
      const anchor = document.createElement('a')
      anchor.href = URL.createObjectURL(await response.blob())
      anchor.download = file.name
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(anchor.href), 10_000)
    } catch { toast('文件下载失败，请刷新列表后重试。') }
    finally { setDownloading(false) }
  }
  return <>
    <header className="wb-files-head">
      <div className="wb-files-tools">
        <Button type="button" variant="ghost" size="xs" onClick={onBack}><UiIcon icon={SemIcons.back} size="xs" />文件列表</Button>
        <IconAction label="复制路径" icon={SemIcons.copy} onClick={() => void copyPath(file.path)} />
        <IconAction label="下载" icon={SemIcons.download} disabled={downloading} onClick={() => void download()} />
        <Button type="button" size="xs" onClick={() => onReference(file.path)}>引用到对话</Button>
      </div>
      <HintTooltip label={file.path} side="bottom"><h2 tabIndex={0}>{file.name}</h2></HintTooltip>
      <small>{[dimensions, formatBytes(file.sizeBytes), sessionTimeLabel(Date.parse(file.modifiedAt))].filter(Boolean).join(' · ')}</small>
    </header>
    {kind === 'markdown' || kind === 'text' ? <TextPreview projectId={projectId} url={url} markdown={kind === 'markdown'} />
      : failed || kind === 'binary' ? <EmptyState icon="file" title={failed ? '此媒体暂时无法播放或显示' : '此格式暂不支持预览'}
        body={file.path} action={{ label: '下载文件', icon: 'download', disabled: downloading, onClick: () => void download() }} />
      : <div className="wb-file-media" data-kind={kind}>
        {kind === 'image' ? <img src={url} alt={file.name} onError={() => setFailed(true)}
          onLoad={({ currentTarget: image }) => setDimensions(image.naturalWidth + ' × ' + image.naturalHeight)} />
          : kind === 'audio' ? <audio src={url} controls preload="metadata" onError={() => setFailed(true)} />
            : <video src={url} controls preload="metadata" onError={() => setFailed(true)} />}
      </div>}
  </>
}

async function copyPath(path: string) {
  try { await navigator.clipboard.writeText(path); toast('已复制路径') }
  catch { toast('复制失败，请检查剪贴板权限。') }
}

export function ProjectFilesPanel({ projectId, target, onOpen, onReference, films }: {
  projectId: string; target: string | null; onOpen: (path: string | null) => void
  onReference: (path: string) => void; films: ReadonlySet<string>
}) {
  const { result, refresh } = useProjectFiles(projectId)
  const [filter, setFilter] = useState<FileFilter>('全部')
  const filterRef = useSlidingIndicator({ activeKey: filter })
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const lastPath = useRef<string | null>(null)
  const items = result?.items
  const path = target && items ? resolveProjectFilePath(target, items) : null
  const file = items?.find(f => f.path === path)
  const matches = useMemo(() => filterProjectFiles(items ?? [], filter, query, films), [items, filter, query, films])
  useEffect(() => {
    if (!panel.current || !items) return
    if (target) {
      panel.current.scrollTop = 0
      panel.current.focus()
      lastPath.current = path
    } else if (lastPath.current) {
      panel.current.querySelector<HTMLElement>('[data-file="' + CSS.escape(lastPath.current) + '"]')?.focus()
      lastPath.current = null
    }
  }, [target, items, path])
  const back = () => onOpen(null)
  return <div className="fw-scroll wb-side-page wb-files" ref={panel} role="tabpanel" aria-label="文件" tabIndex={0}>
    {!target && <header className="wb-files-head">
      <div ref={filterRef} className="wb-filter-row fm-slide fm-slide-track" role="group" aria-label="文件分类">
        <span className="fm-slide-thumb" aria-hidden="true" />
        {fileFilters.map(value => <Button key={value} size="xs" variant="ghost" type="button"
          aria-pressed={value === filter} onClick={() => setFilter(value)}>{value}</Button>)}
      </div>
      <div className="wb-files-tools">
        <Input type="search" aria-label="搜索项目文件" placeholder="搜索文件名或路径" value={query} onChange={e => setQuery(e.target.value)} />
        <IconAction icon={SemIcons.refresh} label="刷新文件" disabled={!result} onClick={refresh} />
      </div>
      {items && items.length >= ARTIFACT_LIST_LIMIT && <small>仅列出最近修改的 {items.length} 个文件</small>}
    </header>}
    {!result ? <HistoryLoading label="正在读取项目文件" />
      : result.error ? <NoticeBanner tone="error" title="项目文件读取失败" body="请检查本机服务后重试。" action={{ label: '重试', onClick: refresh }} />
      : target ? file ? <FilePreview key={file.path} projectId={projectId} file={file} onBack={back} onReference={onReference} />
        : <EmptyState icon="folder-open" title="项目目录中未找到该文件，可能已被移动或位于工作区外" body={result.items.length >= ARTIFACT_LIST_LIMIT ? target + ' · 当前清单仅含最近修改的 ' + result.items.length + ' 个文件。' : target}
          action={{ label: '返回文件列表', onClick: back }} secondary={{ label: '复制路径', onClick: () => void copyPath(target) }} />
      : !matches.length ? <EmptyState icon="folder-open" title={result.items.length ? '没有匹配的文件' : '项目中还没有文件'}
        body={result.items.length ? '请更换分类或搜索词。' : '制作后可在这里预览项目文件。'} />
      : <ul className="wb-files-list" onKeyDown={e => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        e.preventDefault()
        const row = (e.target as HTMLElement).closest('li')
        const next = e.key === 'ArrowUp' ? row?.previousElementSibling : row?.nextElementSibling
        next?.querySelector('button')?.focus()
      }}>
        {matches.map(item => <li key={item.path}>
          <HintTooltip label={item.path} side="left">
            <Button type="button" variant="ghost" data-file={item.path} onClick={() => onOpen(item.path)}>
              <FileKindIcon name={item.name} size="md" />
              <span><b>{item.name}</b><small>{item.path.slice(0, -item.name.length) || '项目根目录'}</small></span>
              <span><small>{formatBytes(item.sizeBytes)}</small>
                <time dateTime={item.modifiedAt}>{sessionTimeLabel(Date.parse(item.modifiedAt))}</time></span>
            </Button>
          </HintTooltip>
        </li>)}
      </ul>}
  </div>
}
