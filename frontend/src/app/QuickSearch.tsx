import { newPreviews } from '@/features/bots/model/members'
import { useBotStore } from '@/features/bots/model/botStore'
import { memberCommands, type CommandContext } from './islandCommands'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { NavGlyph } from '@/shared/icons/NavGlyph'
import { Dialog, DialogContent, DialogTitle, DialogClose } from '@/shared/ui/dialog'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { ToggleGroup, ToggleGroupItem } from '@/shared/ui/toggle-group'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { Button } from '@/shared/ui/button'
import { ProjectThumb } from './ProjectThumb'
import type { ProjectSummary } from '@/features/project/model/projects'
import {
  buildQuickResult, quickProjectDetail, matchSpans, formatRecentTime, isImeEnter, moveIndex,
  type QuickEntry, type QuickPage, type QuickScope,
} from '@/app/quickSearchModel'

interface QuickSearchProps extends CommandContext {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectStatus?: 'loading' | 'failed' | 'ready'
  onRetryProjects?: () => void
  projects: ProjectSummary[]
  openProject: string | null
  pages: QuickPage[]
  onOpenProject?: (id: string) => void
}

export function QuickSearch({ open, onOpenChange, projects, projectStatus, onRetryProjects, openProject, pages, onOpenProject, ...commands }: QuickSearchProps) {
  const composingRef = useRef(false)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  const run = (entry: QuickEntry) => {
    returnFocusRef.current = null
    onOpenChange(false)
    if (entry.kind === 'project') onOpenProject?.(entry.project.id)
    else entry.page.run()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="hm-kcmd-dialog"
        showCloseButton={false}
        aria-describedby={undefined}
        onEscapeKeyDown={(e) => { if (composingRef.current) e.preventDefault() }}
        onOpenAutoFocus={() => {
          composingRef.current = false
          const el = document.activeElement
          returnFocusRef.current = el instanceof HTMLElement && el !== document.body ? el : null
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          const el = returnFocusRef.current
          returnFocusRef.current = null
          if (el?.isConnected) el.focus({ preventScroll: true })
        }}
      >
        <DialogTitle className="sr-only">搜索项目与页面</DialogTitle>
        <QuickSearchPanel commands={commands}
          projects={projects}
          projectStatus={projectStatus}
          onRetryProjects={onRetryProjects}
          openProject={openProject}
          pages={pages}
          composingRef={composingRef}
          onRun={run}
        />
      </DialogContent>
    </Dialog>
  )
}

const SCOPES = [
  { id: 'all', label: '全部' },
  { id: 'projects', label: '项目' },
  { id: 'pages', label: '页面' },
] as const

function markedText(text: string, tokens: string[]) {
  if (!tokens.length) return text
  const ranges = matchSpans(text, tokens)
  if (!ranges.length) return text
  let cursor = 0
  const parts = []
  for (const [start, end] of ranges) {
    parts.push(text.slice(cursor, start), <mark key={start}>{text.slice(start, end)}</mark>)
    cursor = end
  }
  return [...parts, text.slice(cursor)]
}

function QuickSearchPanel({ commands, projects, projectStatus = 'ready', onRetryProjects, openProject, pages, composingRef, onRun }: Pick<QuickSearchProps, 'projects' | 'projectStatus' | 'onRetryProjects' | 'openProject' | 'pages'> & {
  commands: CommandContext
  composingRef: MutableRefObject<boolean>
  onRun: (entry: QuickEntry) => void
}) {
  const uid = useId()
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<QuickScope>('all')
  const scopeRef = useSlidingIndicator({ activeKey: scope, selector: ':scope > [data-state="on"]' })
  const [active, setActive] = useState(0)
  const keyboardNav = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  const { bots } = useBotStore()
  const [previews] = useState(newPreviews)
  const mention = query.trimStart().startsWith('@')
  const standard = useMemo(() => buildQuickResult(projects, pages, query, scope), [projects, pages, query, scope])
  const result = mention ? buildQuickResult([], memberCommands(query, bots, previews, commands), '', 'pages') : standard
  const { flat, tokens } = result
  const waiting = !mention && scope !== 'pages' && projectStatus !== 'ready'
  const truncated = result.projectCount > result.projects.length
  const current = Math.min(active, Math.max(flat.length - 1, 0))
  const optionId = (index: number) => `${uid}-opt-${index}`
  const hasQuery = query.trim().length > 0

  const changeQuery = (next: string) => {
    setQuery(next)
    setActive(0)
    keyboardNav.current = false
    bodyRef.current?.scrollTo({ top: 0 })
  }

  const chooseScope = (next: QuickScope) => {
    setScope(next)
    changeQuery(query)
    inputRef.current?.focus()
  }

  useEffect(() => {
    if (!keyboardNav.current) return
    keyboardNav.current = false
    document.getElementById(`${uid}-opt-${current}`)?.scrollIntoView({ block: 'nearest' })
  }, [current, uid])

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeEnter(e.nativeEvent, composingRef.current)) return
    if (e.key === 'Enter') {
      const entry = flat[current]
      if (entry) {
        e.preventDefault()
        onRun(entry)
      }
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (!flat.length) return
    e.preventDefault()
    keyboardNav.current = true
    setActive(moveIndex(current, e.key === 'ArrowDown' ? 1 : -1, flat.length))
  }

  const renderRow = (entry: QuickEntry, index: number) => {
    const selected = index === current
    const rowProps = {
      id: optionId(index),
      role: 'option' as const,
      'aria-selected': selected,
      'data-active': selected || undefined,
      className: 'hm-kcmd-row',
      onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
      onMouseMove: (e: React.MouseEvent) => { if (index !== current && (e.movementX || e.movementY)) setActive(index) },
      onClick: () => onRun(entry),
    }

    if (entry.kind === 'project') {
      const project = entry.project
      const isCurrent = project.id === openProject
      const detail = quickProjectDetail(project, tokens)
      return (
        <div key={entry.key} {...rowProps} data-current={isCurrent || undefined}>
          <ProjectThumb project={project} className="hm-kcmd-thumb" />
          <span className="hm-kcmd-copy">
            <strong title={project.name}>{markedText(project.name, tokens)}</strong>
            <small title={detail}>{markedText(detail, tokens)}</small>
          </span>
          {isCurrent && <em className="hm-kcmd-tag">当前</em>}
          <time className="hm-kcmd-time" dateTime={project.updatedAt}>{formatRecentTime(project.updatedAt)}</time>
        </div>
      )
    }

    const page = entry.page
    return (
      <div key={entry.key} {...rowProps} data-page="true" data-current={page.current || undefined}>
        <span className="hm-kcmd-thumb is-page" aria-hidden="true">
          <NavGlyph name={page.icon ?? 'ellipsis'} active={selected} />
        </span>
        <span className="hm-kcmd-copy">
          <strong title={page.label}>{markedText(page.label, tokens)}</strong>
          <small>{markedText(page.hint, tokens)}</small>
        </span>
        {page.current && <em className="hm-kcmd-tag">当前</em>}
      </div>
    )
  }

  const projectLabelId = `${uid}-group-projects`
  const pageLabelId = `${uid}-group-pages`

  return (
    <>
      <div className="hm-kcmd-head">
        <UiIcon icon={SemIcons.search} size="lg" tone="dim" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-controls={flat.length > 0 ? `${uid}-list` : undefined}
          aria-activedescendant={flat.length > 0 ? optionId(current) : undefined}
          aria-autocomplete="list"
          aria-label="搜索项目与页面"
          placeholder={scope === 'projects' ? '搜索片名、简介或状态…' : scope === 'pages' ? '搜索页面或功能…' : '搜索项目、页面或 @成员…'}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          value={query}
          onChange={(event) => changeQuery(event.target.value)}
          onCompositionStart={() => { composingRef.current = true }}
          onCompositionEnd={() => { window.setTimeout(() => { composingRef.current = false }, 0) }}
          onKeyDown={onKeyDown}
        />
        {query && (
          <Button
            variant="ghost"
            size="xs"
            type="button"
            className="hm-kcmd-clear"
            aria-label="清空搜索"
            onClick={() => { changeQuery(''); inputRef.current?.focus() }}
          >
            <UiIcon icon={SemIcons.close} size="xs" />
          </Button>
        )}
        <DialogClose asChild>
          <Button type="button" size="xs" variant="ghost" className="hm-kcmd-close" aria-label="关闭搜索">关闭</Button>
        </DialogClose>
      </div>
      {!mention && <div className="hm-kcmd-options">
        <ToggleGroup ref={scopeRef} type="single" size="sm" value={scope} aria-label="搜索范围" className="hm-kcmd-scope fm-slide fm-slide-track"
          onValueChange={(value) => {
            const next = SCOPES.find((option) => option.id === value)
            if (next) chooseScope(next.id)
          }}>
          <span className="fm-slide-thumb" aria-hidden="true" />
          {SCOPES.map(({ id, label }) => <ToggleGroupItem key={id} value={id}>{label}</ToggleGroupItem>)}
        </ToggleGroup>
        {truncated && <Button type="button" size="xs" variant="ghost" className="hm-kcmd-more" onClick={() => chooseScope('projects')}>
          全部 {result.projectCount} 个项目 <UiIcon icon={SemIcons.chevronRight} size="xs" />
        </Button>}
        {flat.length > 0 && <span className="hm-kcmd-position" aria-hidden="true">{current + 1} / {flat.length}</span>}
      </div>}

      <div className="hm-kcmd-body" ref={bodyRef}>
        {waiting && (
          <div className="hm-kcmd-notice" role="status">
            {projectStatus === 'loading' ? '正在读取项目…' : (
              <>
                <UiIcon icon={SemIcons.warning} size="sm" />
                <span>{projects.length ? '项目更新失败，显示上次的结果' : '暂时读不到项目'}</span>
                {onRetryProjects && <Button variant="ghost" size="xs" onClick={() => {
                  inputRef.current?.focus()
                  onRetryProjects()
                }}>重试</Button>}
              </>
            )}
          </div>
        )}
        {flat.length > 0 ? (
          <div className="hm-kcmd-list" id={`${uid}-list`} role="listbox" aria-label="项目与页面">
            {result.projects.length > 0 && (
              <div className="hm-kcmd-group" role="group" aria-labelledby={projectLabelId}>
                <span className="hm-kcmd-label" id={projectLabelId}>{hasQuery || scope === 'projects' ? '项目' : '最近项目'}{truncated && <small>显示 {result.projects.length} / {result.projectCount}</small>}</span>
                {flat.slice(0, result.projects.length).map(renderRow)}
              </div>
            )}
            {result.pages.length > 0 && (
              <div className="hm-kcmd-group" role="group" aria-labelledby={pageLabelId}>
                <span className="hm-kcmd-label" id={pageLabelId}>{mention ? '项目成员' : '页面'}</span>
                {flat.slice(result.projects.length).map((entry, index) => renderRow(entry, result.projects.length + index))}
              </div>
            )}
          </div>
        ) : !waiting && (
          <div className="hm-kcmd-empty">
            <EmptyState icon="search" title={hasQuery ? '没有匹配的结果' : '还没有项目'}
              body={hasQuery ? (scope === 'pages' ? '试试页面名称或功能，例如「主题」。' : '试试片名、简介中的词或项目状态。') : '创建项目后，就能在这里搜索。'}
              action={scope === 'all' ? undefined : { label: '搜索全部', onClick: () => chooseScope('all') }} />
          </div>
        )}
      </div>

      <div className="hm-kcmd-foot" aria-hidden="true">
        {flat.length > 0 && <>
          <span><kbd>↑</kbd><kbd>↓</kbd>选择</span>
          <span><kbd>Enter</kbd>打开</span>
        </>}
        <span><kbd>Esc</kbd>关闭</span>
      </div>

      <div className="sr-only" role="status" aria-live="polite">
        {hasQuery ? (flat.length > 0 ? `${flat.length} 个结果` : waiting ? '' : '没有匹配的结果') : ''}
      </div>
    </>
  )
}
