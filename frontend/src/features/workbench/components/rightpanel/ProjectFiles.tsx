import { useEffect, useRef, useState, type Ref } from 'react'
import { studioHttpApi } from '@/api'
import type { ProjectArtifactList } from '@/api/artifacts'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Input } from '@/shared/ui/input'

/** 目录跟随当前工程，打开时才请求文件清单，切项目或关闭时取消读取。 */
export function ProjectFiles({ projectId, onInsert }: { projectId: string; onInsert?: (path: string) => void }) {
  const [open, setOpen] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const inserted = useRef(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <HintTooltip label="工作目录与项目文件" side="top">
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" className="wc-file-trigger" aria-label="工作目录与项目文件">
            <UiIcon icon={SemIcons.folder} size="sm" /><span>项目文件</span>
          </Button>
        </PopoverTrigger>
      </HintTooltip>
      <PopoverContent className="wc-pop wc-files" side="top" align="start" sideOffset={8}
        collisionPadding={10} aria-label="项目文件"
        onOpenAutoFocus={event => { event.preventDefault(); search.current?.focus() }}
        onCloseAutoFocus={event => {
          if (inserted.current) event.preventDefault()
          inserted.current = false
        }}>
        {open && <FileList search={search} key={projectId} projectId={projectId} onInsert={onInsert && (path => {
          inserted.current = true
          setOpen(false)
          onInsert(path)
        })} />}
      </PopoverContent>
    </Popover>
  )
}

function FileList({ projectId, onInsert, search }: { search: Ref<HTMLInputElement>; projectId: string; onInsert?: (path: string) => void }) {
  const [files, setFiles] = useState<ProjectArtifactList | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    studioHttpApi().artifacts.list(projectId, { signal }).then(data => {
      if (!signal.aborted) setFiles(data)
    }).catch(() => {
      if (!signal.aborted) setError('无法读取项目文件，请重试。')
    })
    return () => controller.abort()
  }, [projectId, attempt])

  const root = files?.rootPath
  const visible = files?.items.filter(item => item.path.toLowerCase().includes(query.toLowerCase().trim())) ?? []
  const refresh = () => { setError(''); setFiles(null); setNotice(''); setAttempt(value => value + 1) }
  return (
    <>
      <header>
        <strong>项目工作目录</strong>
        <HintTooltip label="刷新文件" side="top">
          <Button variant="ghost" type="button" size="icon-xs" aria-label="刷新文件" onClick={refresh}>
            <UiIcon icon={SemIcons.refresh} size="sm" />
          </Button>
        </HintTooltip>
      </header>
      <Input ref={search} type="search" aria-label="搜索项目文件" placeholder="搜索文件名或路径" value={query} onChange={event => setQuery(event.target.value)} />
      {error ? <p role="alert">{error} <Button type="button" size="xs" variant="outline" onClick={refresh}>重试</Button></p>
        : !files ? <p role="status">正在读取目录…</p> : (
          <>
            {root ? <div className="wc-dir">
              <span dir="auto">{root}</span>
              <HintTooltip label="复制目录路径" side="top">
                <Button type="button" variant="ghost" size="icon-xs" aria-label="复制目录路径"
                  onClick={async () => {
                    try { await navigator.clipboard.writeText(root); setNotice('目录路径已复制') }
                    catch { setNotice('无法自动复制，请选中上方路径复制。') }
                  }}>
                  <UiIcon icon={SemIcons.copy} size="sm" />
                </Button>
              </HintTooltip>
            </div> : <p>当前项目还没有可用的目录路径。</p>}
            {notice && <small role="status">{notice}</small>}
            <div className="wc-files-list">
              {visible.length === 0 && <p>{query.trim() ? '没有匹配的文件' : '项目中暂无可列出的文件'}</p>}
              {visible.map(file => (
                <Button key={file.path} type="button" variant="ghost" aria-label={`插入文件路径 ${file.path}`} disabled={!onInsert} onClick={() => onInsert?.(file.path)}>
                  <UiIcon icon={SemIcons.file} size="sm" />
                  <span dir="auto">{file.path}</span>
                  <UiIcon icon={SemIcons.plus} size="sm" />
                </Button>
              ))}
            </div>
            <small>{onInsert ? '点击文件，将相对路径插入草稿。' : '当前任务结束后可插入路径。'}</small>
          </>
        )}
    </>
  )
}
