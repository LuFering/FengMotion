import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useConsoleRecords } from '../hooks/rightpanel/useConsoleRecords'
import { useExtractProduction } from '@/features/workflow/hooks/useExtractProduction'
import type { WorkbenchConsoleProps } from './console/WorkbenchConsole'
import { RecordPanel } from './console/RecordPanel'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import type { ProjectSceneState } from '@/api/taskClient'
import type { SceneVersionsHook } from '@/features/workbench/hooks/useSceneVersions'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { studioHttpApi } from '@/api'
import { posterUrl } from '@/api/projectClient'
import { downloadDeliverable, exportFileName } from '@/features/workbench/hooks/stage/useWorkbenchExport'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { HintTooltip } from '@/shared/ui/tooltip'
import { HistoryHeader, HistoryLoading } from './ConsoleChrome'
import { HistoricalLivePreviewDialog } from './HistoricalLivePreviewDialog'

interface SceneVersionPanelProps extends Pick<WorkbenchConsoleProps, 'messages' | 'onRevealRound' | 'draftRender' |
  'onOpenBots' | 'onOpenWorkflow' | 'projectRuns' | 'realRenderBusy'> {
  activeSessionId: string | null
  history?: 'versions' | 'task'
  onHistory: (view: 'versions' | 'task') => void
  onCheckpoints: () => void
  onRetryPrompt: (prompt: string) => void
  onOpenVersions: (version: number) => void
  projectId: string
  projectName?: string
  scene?: ProjectSceneState | null
  versions: SceneVersionsHook
  viewedVersion?: number
  /** 当前工作稿存在未出片改动时，恢复确认明确提醒覆盖风险 */
  dirtyDraft?: boolean | null
  /** 统一走工作台的恢复二次确认弹窗，避免在窄侧栏卡片内挤压展示 */
  onRequestRestore?: (version: number) => void
  onNotice?: (message: string) => void
  onView?: (visual: StageVisual) => void
  onCompare?: (left: StageVisual, right: StageVisual) => void
  onClose?: () => void
  /** 从别处（如「记录」页）跳过来时定位并高亮这一版 */
  revealVersion?: number
  /** 高亮结束后回调，宿主据此清掉 revealVersion */
  onRevealed?: () => void
}

const when = (iso: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const h = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${m}/${day} ${h}:${min}`
}

function versionVisual(projectId: string, item: SceneVersionsHook['versions'][number]): StageVisual {
  const artifactUrl = item.artifactPath
    ? studioHttpApi().artifacts.contentUrl(projectId, item.artifactPath)
    : ''
  return {
    id: `scene:${item.version}`,
    name: item.editSummary || item.prompt || `场景版本 v${item.version}`,
    tierLabel: `版本 v${item.version}`,
    tier: 'final',
    media: 'video',
    file: artifactUrl,
    ...(item.artifactPath ? { posterUrl: posterUrl(projectId, item.version) } : {}),
    runId: '',
    artifactId: item.artifactPath || '',
    artifactPath: item.artifactPath || undefined,
    workflowId: '',
    createdAt: item.createdAt || '',
    artifactKind: 'render',
    stale: false,
    revision: item.version,
    origin: 'scene',
  }
}

/** 提炼面向创作的真实用户原话，彻底剥离注入的内部上下文 */
function cleanCreativeTitle(summary?: string, prompt?: string, version = 1): string {
  const isCodeMachineStr = (s?: string) =>
    !s || s.includes('渲染项目工程') || s.includes('src/index.tsx') || s.includes('DotFilm')

  const extractCleanUserText = (raw?: string): string => {
    if (!raw) return ''
    let cleaned = raw
    if (/^\[form answers/.test(cleaned.trim())) {
      const answers = cleaned.split('\n').filter(line => /^\s*- /.test(line)).map(line => line.replace(/^\s*- [^:：]+[:：]\s*/, '').trim()).filter(Boolean)
      return answers.length ? `已选：${answers.join(' · ')}` : '已确认制作方向'
    }
    const userWords = cleaned.lastIndexOf('用户原话：')
    if (userWords >= 0) cleaned = cleaned.slice(userWords + 5)
    // 剥离向 AI 注入的上下文标记、定位坐标与约束词
    if (cleaned.includes('用户指定的目标与上下文')) {
      cleaned = cleaned.split('用户指定的目标与上下文')[0]
    }
    if (cleaned.includes('保留与修改要求：')) {
      cleaned = cleaned.split('保留与修改要求：')[0]
    }
    if (cleaned.includes('若无法定位目标')) {
      cleaned = cleaned.split('若无法定位目标')[0]
    }
    cleaned = cleaned.trim()
    // 过滤掉内部代码路径或占位字符串
    if (isCodeMachineStr(cleaned)) return ''
    return cleaned
  }

  const cleanPrompt = extractCleanUserText(prompt)
  if (cleanPrompt) return cleanPrompt

  const cleanSummary = extractCleanUserText(summary)
  if (cleanSummary) return cleanSummary

  if (version === 1) return '初始工程生成'
  return `第 ${version} 版调整`
}

/** 服务端可能要校验整段视频并抽帧。仅当这一版首次进入可见区域时取图。 */
function VersionPoster({ src }: { src?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!src || !ref.current || visible) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [src, visible])
  return (
    <span ref={ref} className="wb-version-poster" aria-hidden="true">
      <UiIcon icon={SemIcons.film} size="md" />
      {src && visible && !failed && <img src={src} alt="" decoding="async" onError={() => setFailed(true)} />}
    </span>
  )
}

export function SceneVersionPanel({
  projectId,
  projectName,
  scene,
  versions,
  viewedVersion,
  dirtyDraft = false,
  onRequestRestore,
  onNotice,
  onView,
  onCompare,
  onClose,
  revealVersion,
  onRevealed, history = 'versions', onHistory, onCheckpoints, draftRender, onOpenWorkflow, onOpenBots, projectRuns,
  onRevealRound, messages, activeSessionId, realRenderBusy, onRetryPrompt, onOpenVersions,
}: SceneVersionPanelProps) {
  const records = useConsoleRecords(projectId, messages, activeSessionId, onNotice, realRenderBusy)
  const { save, saving } = useExtractProduction(projectId, target => onOpenWorkflow?.(target))
  const { versions: items, loading, loadError, restoring, failure, restore, clearFailure } = versions
  const [confirming, setConfirming] = useState<number | null>(null)
  const [downloadingVersion, setDownloadingVersion] = useState<number | null>(null)
  const downloadingRef = useRef(false)
  const [compareSelection, setCompareSelection] = useState<number[]>([])
  const [historicalPreview, setHistoricalPreview] = useState<number | null>(null)
  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0 }, [history])
  const rowRefs = useRef<Record<number, HTMLDivElement | null>>({})
  const lastReveal = useRef<number | undefined>(undefined)
  const revealTimer = useRef<number | null>(null)
  /* 定位高亮由 revealVersion 这个 prop 驱动：等这一版出现在列表里再滚动，1.6 秒后告诉宿主可以清掉。
     高亮本身不另存状态（只由 prop 派生），所以宿主每次重渲染也不会重复闪。 */
  useEffect(() => {
    if (history !== 'versions' || revealVersion === undefined) { lastReveal.current = undefined; return }
    /* 列表还没加载出这一版：先不标记已处理，等它出现再滚动高亮 */
    if (!items.some((it) => it.version === revealVersion)) return
    if (lastReveal.current === revealVersion) return
    lastReveal.current = revealVersion
    rowRefs.current[revealVersion]?.scrollIntoView({ block: 'center' })
    if (revealTimer.current) window.clearTimeout(revealTimer.current)
    revealTimer.current = window.setTimeout(() => onRevealed?.(), 1800)
  }, [revealVersion, items, onRevealed, history])
  useEffect(() => () => { if (revealTimer.current) window.clearTimeout(revealTimer.current) }, [])
  const lastRestored = versions.lastRestored
  const currentVersion = scene?.initialized ? scene.version : (items[0]?.version ?? 0)
  const versionsRef = useSlidingIndicator({ activeKey: viewedVersion ?? currentVersion, selector: ':scope > [data-viewing]', deps: [items] })

  const handleDownloadVersion = async (item: SceneVersionsHook['versions'][number]) => {
    if (downloadingRef.current || !item.artifactPath) return
    downloadingRef.current = true
    setDownloadingVersion(item.version)
    try {
      const visual = versionVisual(projectId, item)
      const outcome = await downloadDeliverable(visual, exportFileName(projectName, item.version, visual.file))
      if (!outcome.notified) onNotice?.(outcome.message)
    } finally {
      downloadingRef.current = false
      setDownloadingVersion(null)
    }
  }

  const playable = items.filter((it) => it.artifactPath)
  const selected = compareSelection.filter((version) => playable.some((it) => it.version === version))

  const toggleCompare = (v: number) => {
    setCompareSelection(selected.includes(v) ? selected.filter((id) => id !== v) : [...selected.slice(-1), v])
  }

  const handleStartCompare = () => {
    if (selected.length !== 2 || !onCompare) return
    const v1 = items.find((i) => i.version === selected[0])
    const v2 = items.find((i) => i.version === selected[1])
    if (v1?.artifactPath && v2?.artifactPath) {
      onCompare(versionVisual(projectId, v1), versionVisual(projectId, v2))
    }
  }

  return (
    <div ref={scroll} className={'fw-scroll wb-side-page ' + (history === 'task' ? 'wb-rec' : 'wb-version-history')}
      tabIndex={0} role="tabpanel" aria-label={history === 'task' ? '执行日志' : '成片版本'}>
      <HistoryHeader view={history} onChange={onHistory}>
        {history === 'versions' && items.length > 0 && <span>{items.length} 个版本</span>}
      </HistoryHeader>
      {history === 'task' ? <RecordPanel projectId={projectId} records={records} onRevealRound={onRevealRound}
        projectRuns={projectRuns} onOpenBots={onOpenBots} onOpenWorkflow={onOpenWorkflow}
        onRetry={item => onRetryPrompt(item.prompt!)} onOpenVersions={onOpenVersions} /> : <>
      <HistoricalLivePreviewDialog projectId={projectId} version={historicalPreview} onClose={() => setHistoricalPreview(null)} />
      {dirtyDraft === true && <section className="wb-current-draft">
        <h3><UiIcon icon={SemIcons.edit} size="sm" />当前工作稿</h3>
        <p>工作稿有未出片改动</p>
        <div className="wb-sheet-actions">
          <Button size="xs" disabled={!draftRender || draftRender.busy || !!draftRender.renderBlockedReason}
            onClick={draftRender?.onRender}>{draftRender?.rendering ? draftRender.renderLabel || '正在出片' : draftRender?.reconnect ? '重新连接' : '出片'}</Button>
          <Button size="xs" variant="ghost" onClick={onCheckpoints}>查看对话改动</Button>
        </div>
        {!draftRender && <small>尚未检测到可出片的工程。</small>}
        {draftRender?.renderBlockedReason && <small>{draftRender.renderBlockedReason}</small>}
      </section>}
      {onCompare && playable.length > 1 && <div className="wb-version-compare">
        {selected.length === 0 && <span>勾选两版对比</span>}
        {selected.length === 1 && <span role="status">再选一版进行对比</span>}
        {selected.length === 2 && (
          <Button size="xs" type="button" onClick={handleStartCompare}>
            <UiIcon icon={SemIcons.swap} size="xs" />对比 v{selected[0]} 与 v{selected[1]}
          </Button>
        )}
      </div>}

      {failure && <FailureNotice failure={failure} onDismiss={clearFailure} />}

      {lastRestored && (
        <div className="p-2.5 rounded-lg bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] border border-[color-mix(in_srgb,var(--ok)_25%,transparent)] text-xs text-[var(--ok)] flex items-center gap-2 mt-2" role="status">
          <UiIcon icon={STATUS_ICONS.done} size="sm" className="shrink-0" />
          <span>已基于 v{lastRestored.fromVersion} 恢复，生成新版本 v{lastRestored.version}。</span>
        </div>
      )}

      {loading && items.length === 0 && <HistoryLoading label="正在读取版本历史" />}
      {loading && items.length > 0 && (
        <p role="status" className="flex items-center justify-center gap-1.5 text-xs text-[var(--tx3)] py-2">
          <UiIcon icon={STATUS_ICONS.running} size="xs" />
          正在刷新版本历史…
        </p>
      )}
      {loadError && !loading && (
        <NoticeBanner tone="error" role="alert" title="版本历史读取失败" body={loadError}
          action={{ label: '重试', icon: 'refresh', onClick: () => void versions.refresh() }} />
      )}

      {!loading && !loadError && items.length === 0 && (
        <EmptyState icon="layers" title="暂无历史版本" body="生成第一版后，可在这里回看成片、对比改动。" />
      )}

      <div ref={versionsRef} className="wb-version-list fm-slide">
        <span className="fm-slide-thumb" aria-hidden="true" />
        {items.map((item) => {
          const original = records.items.find(record => record.version === item.version && record.userMessageId)
          const isCurrent = item.version === currentVersion
          const isViewing = viewedVersion !== undefined ? item.version === viewedVersion : isCurrent
          const isSelectedForCompare = selected.includes(item.version)
          const isConfirming = confirming === item.version
          const sourceProject = 'kind' in item.film && item.film.kind === 'project-render'
          const canRestore = !sourceProject || ('sourceSnapshot' in item.film && !!item.film.sourceSnapshot)
          const canLivePreview = sourceProject && 'sourceSnapshot' in item.film && Boolean(item.film.sourceSnapshot && item.film.sourceHash)
          const title = cleanCreativeTitle(item.editSummary, item.prompt, item.version)

          return (
            <div key={item.version} ref={(el) => { rowRefs.current[item.version] = el }} className="wb-version-row"
                 data-viewing={isViewing || undefined} data-selected={isSelectedForCompare || undefined} data-flash={(revealVersion !== undefined && revealVersion === item.version) || undefined}>
              <div className="wb-version-line">
                <HintTooltip side="top" enabled={!item.artifactPath || title.length > 18}
                  label={item.artifactPath ? title : '此版本没有可播放的成片'}>
                  <Button type="button" variant="ghost" className="wb-version-preview" disabled={!item.artifactPath || !onView}
                    aria-label={`v${item.version} ${title}`} aria-current={isViewing || undefined}
                    onClick={() => onView?.(versionVisual(projectId, item))}>
                    <VersionPoster src={item.artifactPath ? posterUrl(projectId, item.version) : undefined} />
                    <span className="wb-version-meta">
                      <span className="wb-version-index">v{item.version}</span>
                      {isCurrent ? (
                        <span className="wb-version-state" data-state="current"><i className="fm-dot" data-s="done" aria-hidden="true" />当前</span>
                      ) : isViewing ? (
                        <span className="wb-version-state" data-state="viewing"><i className="fm-dot" data-s="waiting" aria-hidden="true" />查看中</span>
                      ) : null}
                    </span>
                    <strong>{title}</strong>
                    <span className="wb-version-info">
                      {item.createdAt && <time dateTime={item.createdAt}>{when(item.createdAt)}</time>}
                      {item.source === 'restore' && item.fromVersion && <span>恢复自 v{item.fromVersion}</span>}
                      {!item.artifactPath && <span>暂无成片</span>}
                    </span>
                  </Button>
                </HintTooltip>
                <div className="wb-version-actions">
                  {onCompare && item.artifactPath && playable.length > 1 && (
                    <HintTooltip side="top" label={isSelectedForCompare ? '已选入对比，点击取消' : '选入对比（勾选两版）'}>
                      <Button variant="ghost" size="icon-sm"
                        type="button"
                        className="wb-version-pick"
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleCompare(item.version)
                        }}
                        aria-pressed={isSelectedForCompare}
                        aria-label={`${isSelectedForCompare ? '取消对比' : '勾选对比'} v${item.version}`}
                      >
                        <UiIcon icon={isSelectedForCompare ? SemIcons.checkSquare : SemIcons.square} size="xs" />
                      </Button>
                    </HintTooltip>
                  )}

                  {((!isCurrent && canRestore) || Boolean(item.artifactPath) || onOpenWorkflow) && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm"
                          type="button"
                          className="wb-version-more"
                          aria-label={`v${item.version} 更多操作`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <UiIcon icon={SemIcons.more} size="xs" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="text-xs">
                        {onOpenWorkflow && <DropdownMenuItem disabled={saving || draftRender?.busy} onSelect={() => void save(item.version)}>
                          存为工作流（析木）
                        </DropdownMenuItem>}
                        {item.artifactPath && (
                          <DropdownMenuItem
                            className="cursor-pointer"
                            disabled={downloadingVersion !== null}
                            onClick={(e) => {
                              e.stopPropagation()
                              void handleDownloadVersion(item)
                            }}
                          >
                            <span>{downloadingVersion === item.version ? `正在下载 v${item.version}…` : `下载 v${item.version}`}</span>
                          </DropdownMenuItem>
                        )}
                        {canLivePreview && (
                          <>
                            {item.artifactPath && <DropdownMenuSeparator />}
                            <DropdownMenuItem className="cursor-pointer" onClick={(e) => { e.stopPropagation(); setHistoricalPreview(item.version) }}>
                              <span>源码只读预览 v{item.version}</span>
                            </DropdownMenuItem>
                          </>
                        )}
                        {!isCurrent && canRestore && (
                          <>
                            {item.artifactPath && <DropdownMenuSeparator />}
                            <DropdownMenuItem
                              className="text-[var(--warn)] focus:text-[var(--warn)] focus:bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] cursor-pointer"
                              onClick={(e) => {
                                e.stopPropagation()
                                clearFailure()
                                if (onRequestRestore) onRequestRestore(item.version)
                                else setConfirming(item.version)
                              }}
                            >
                              <span>恢复工程到此版本 (v{item.version})</span>
                            </DropdownMenuItem>
                          </>
                        )}
                        {item.artifactPath && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="cursor-pointer"
                              onClick={(e) => {
                                e.stopPropagation()
                                window.open(studioHttpApi().artifacts.contentUrl(projectId, item.artifactPath!), '_blank')
                              }}
                            >
                              <span>在新窗口打开产物视频</span>
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </div>

              {original?.userMessageId && <Button type="button" size="xs" variant="ghost" className="wb-version-round"
                onClick={() => onRevealRound(original.userMessageId!, original.sessionId)}>
                <UiIcon icon={SemIcons.chat} size="xs" />回原对话
              </Button>}

              {/* 恢复确认浮层 */}
              {isConfirming && (
                <div
                  className="mt-2 p-2.5 rounded-lg bg-[var(--hole)] border border-[var(--line)] text-xs flex flex-col gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-1.5 text-[var(--warn)] font-medium">
                    <UiIcon icon={SemIcons.warning} size="xs" />
                    <span>确认恢复到 v{item.version}？</span>
                  </div>
                  <p className="text-[11px] text-[var(--tx2)] leading-relaxed">
                    {dirtyDraft === null
                      ? `工作稿状态未知，恢复可能覆盖尚未出片的修改。已有成片仍保留在记录里。`
                      : dirtyDraft
                      ? `当前工作稿有尚未出片的改动，恢复后会被 v${item.version} 的工程内容覆盖；原有版本记录仍保留。`
                      : `将以 v${item.version} 的工程内容创建新版本继续编辑，当前版本仍保留在记录里。`}
                  </p>
                  <div className="flex items-center justify-end gap-2 mt-1">
                    <Button size="sm" variant="outline"
                      type="button"
                      onClick={() => setConfirming(null)}
                    >
                      取消
                    </Button>
                    <Button size="sm"
                      type="button"
                      disabled={restoring !== null}
                      onClick={async () => {
                        const ok = await restore(item.version, currentVersion || undefined)
                        setConfirming(null)
                        if (ok && onClose) onClose()
                      }}
                    >
                      {restoring === item.version && <UiIcon icon={STATUS_ICONS.running} size="xs" />}
                      {restoring === item.version ? '恢复中…' : '确认恢复'}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      </>}
    </div>
  )
}

function FailureNotice({ failure, onDismiss }: { failure: { reason?: string; message: string } | string; onDismiss: () => void }) {
  const msg = typeof failure === 'string' ? failure : failure.message
  return (
    <NoticeBanner className="mt-2" tone="error" title={msg} dismiss={{ label: '关闭', onClick: onDismiss }} />
  )
}
