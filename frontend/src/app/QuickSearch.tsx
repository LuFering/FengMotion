import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { ProjectThumb } from './ProjectThumb'
import type { ProjectSummary } from '@/features/project/model/projects'
import {
  buildQuickResult, formatProjectMeta, formatRecentTime, highlightSegments, isImeEnter, moveIndex,
  type QuickEntry, type QuickPage,
} from '@/app/quickSearchModel'

function HighlightText({ text, query }: { text: string; query: string }) {
  const segments = highlightSegments(text, query)
  return (
    <>
      {segments.map((segment, index) => (
        segment.matched
          ? <mark key={index} className="hm-kcmd-mark">{segment.text}</mark>
          : <span key={index}>{segment.text}</span>
      ))}
    </>
  )
}

interface QuickSearchProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  projects: ProjectSummary[]
  openProject: string | null
  pages: QuickPage[]
  onOpenProject?: (id: string) => void
}

export function QuickSearch({ open, onOpenChange, projects, openProject, pages, onOpenProject }: QuickSearchProps) {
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
        <QuickSearchPanel
          projects={projects}
          openProject={openProject}
          pages={pages}
          composingRef={composingRef}
          onRun={run}
        />
      </DialogContent>
    </Dialog>
  )
}

function QuickSearchPanel({ projects, openProject, pages, composingRef, onRun }: {
  projects: ProjectSummary[]
  openProject: string | null
  pages: QuickPage[]
  composingRef: MutableRefObject<boolean>
  onRun: (entry: QuickEntry) => void
}) {
  const uid = useId()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const keyboardNav = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  const result = useMemo(() => buildQuickResult(projects, pages, query), [projects, pages, query])
  const { flat } = result
  const current = Math.min(active, Math.max(flat.length - 1, 0))
  const optionId = (index: number) => `${uid}-opt-${index}`
  const hasQuery = query.trim().length > 0

  const changeQuery = (next: string) => {
    setQuery(next)
    setActive(0)
    keyboardNav.current = false
    bodyRef.current?.scrollTo({ top: 0 })
  }

  useEffect(() => {
    if (!keyboardNav.current) return
    keyboardNav.current = false
    document.getElementById(`${uid}-opt-${current}`)?.scrollIntoView({ block: 'nearest' })
  }, [current, uid])

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (isImeEnter(e.nativeEvent, composingRef.current)) return
      const entry = flat[current]
      if (entry) {
        e.preventDefault()
        onRun(entry)
      }
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (isImeEnter(e.nativeEvent, composingRef.current) || flat.length === 0) return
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
      onMouseMove: () => { if (index !== current) setActive(index) },
      onClick: () => onRun(entry),
    }

    if (entry.kind === 'project') {
      const project = entry.project
      const isCurrent = project.id === openProject
      return (
        <div key={entry.key} {...rowProps} data-current={isCurrent || undefined}>
          <ProjectThumb project={project} className="hm-kcmd-thumb" />
          <span className="hm-kcmd-copy">
            <strong title={project.name}>{hasQuery ? <HighlightText text={project.name} query={query} /> : project.name}</strong>
            <small>{hasQuery ? <HighlightText text={formatProjectMeta(project)} query={query} /> : formatProjectMeta(project)}</small>
          </span>
          {isCurrent && <em className="hm-kcmd-tag">当前</em>}
          <time className="hm-kcmd-time" dateTime={project.updatedAt}>{formatRecentTime(project.updatedAt)}</time>
        </div>
      )
    }

    const page = entry.page
    return (
      <div key={entry.key} {...rowProps} data-current={page.current || undefined}>
        <span className="hm-kcmd-thumb is-page" aria-hidden="true">
          <UiIcon icon={SemIcons.forward} size="sm" tone="dim" />
        </span>
        <span className="hm-kcmd-copy">
          <strong title={page.label}>{hasQuery ? <HighlightText text={page.label} query={query} /> : page.label}</strong>
          <small>{hasQuery ? <HighlightText text={page.hint} query={query} /> : page.hint}</small>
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
        <UiIcon icon={SemIcons.search} size="sm" tone="dim" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-controls={flat.length > 0 ? `${uid}-list` : undefined}
          aria-activedescendant={flat.length > 0 ? optionId(current) : undefined}
          aria-autocomplete="list"
          aria-label="搜索项目与页面"
          placeholder="搜索项目与页面…"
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
            清空
          </Button>
        )}
        <kbd aria-hidden="true">Esc</kbd>
      </div>

      <div className="hm-kcmd-body" ref={bodyRef}>
        {flat.length > 0 ? (
          <div className="hm-kcmd-list" id={`${uid}-list`} role="listbox" aria-label="项目与页面">
            {result.projects.length > 0 && (
              <div className="hm-kcmd-group" role="group" aria-labelledby={projectLabelId}>
                <span className="hm-kcmd-label" id={projectLabelId}>{hasQuery ? '项目' : '最近项目'}</span>
                {flat.slice(0, result.projects.length).map(renderRow)}
              </div>
            )}
            {result.pages.length > 0 && (
              <div className="hm-kcmd-group" role="group" aria-labelledby={pageLabelId}>
                <span className="hm-kcmd-label" id={pageLabelId}>页面</span>
                {flat.slice(result.projects.length).map((entry, index) => renderRow(entry, result.projects.length + index))}
              </div>
            )}
          </div>
        ) : (
          <p className="hm-kcmd-empty">没有匹配「{query.trim()}」的项目或页面</p>
        )}
      </div>

      <div className="hm-kcmd-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd>选择</span>
        <span><kbd>↵</kbd>打开</span>
        <span><kbd>Esc</kbd>关闭</span>
      </div>

      <div className="sr-only" role="status" aria-live="polite">
        {hasQuery ? (flat.length > 0 ? `${flat.length} 个结果` : '没有匹配的项目或页面') : ''}
      </div>
    </>
  )
}
