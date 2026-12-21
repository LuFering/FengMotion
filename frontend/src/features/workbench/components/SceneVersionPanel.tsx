import { useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import type { ProjectSceneState } from '@/api/taskClient'
import type { SceneVersionsHook } from '@/features/workbench/hooks/useSceneVersions'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { studioHttpApi } from '@/api'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'

interface SceneVersionPanelProps {
  projectId: string
  scene?: ProjectSceneState | null
  versions: SceneVersionsHook
  viewedVersion?: number
  onView?: (visual: StageVisual) => void
  onCompare?: (left: StageVisual, right: StageVisual) => void
  onClose?: () => void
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

export function SceneVersionPanel({
  projectId,
  scene,
  versions,
  viewedVersion,
  onView,
  onCompare,
  onClose,
}: SceneVersionPanelProps) {
  const { versions: items, loading, loadError, restoring, failure, restore, clearFailure } = versions
  const [confirming, setConfirming] = useState<number | null>(null)
  const [compareSelection, setCompareSelection] = useState<number[]>([])
  const scrollRef = useRef<HTMLDivElement>(null)
  const lastRestored = versions.lastRestored
  const currentVersion = scene?.initialized ? scene.version : (items[0]?.version ?? 0)

  const toggleCompare = (v: number) => {
    setCompareSelection((prev) => {
      if (prev.includes(v)) return prev.filter((id) => id !== v)
      if (prev.length >= 2) return [prev[1], v]
      return [...prev, v]
    })
  }

  const handleStartCompare = () => {
    if (compareSelection.length !== 2 || !onCompare) return
    const v1 = items.find((i) => i.version === compareSelection[0])
    const v2 = items.find((i) => i.version === compareSelection[1])
    if (v1?.artifactPath && v2?.artifactPath) {
      onCompare(versionVisual(projectId, v1), versionVisual(projectId, v2))
    }
  }

  return (
    <div className="fw-scroll wb-version-history" ref={scrollRef} role="tabpanel" aria-label="版本">
      {items.length > 0 && <div className="wb-history-heading">
        <span>{items.length} 个版本</span>
        {compareSelection.length === 1 && <span role="status">再选一版进行对比</span>}
        {compareSelection.length === 2 && onCompare && (
          <Button size="sm" type="button" onClick={handleStartCompare}>
            <UiIcon icon={SemIcons.swap} size="xs" />对比 v{compareSelection[0]} 与 v{compareSelection[1]}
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

      {/* 一条都还没读到：画版本行骨架（外层 p-2.5 + 标题行 13px + 徽标行 11px，与真实行同结构，读完不跳）；
          已有列表只是在刷新：一行提示，不把已显示的列表往下推 */}
      {loading && items.length === 0 && (
        <div className="flex flex-col gap-1 mt-2" role="status" aria-label="正在读取版本历史">
          {[78, 62, 70].map((w) => (
            <div key={w} aria-hidden="true" className="w-full p-2.5 rounded-lg border border-transparent flex flex-col gap-1.5">
              <div className="text-[13px] leading-snug">
                <span className="fm-skeleton-line" style={{ display: 'inline-block', verticalAlign: 'middle', width: `${w}%`, height: '0.75em' }} />{'​'}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[11px] px-1.5 py-0.5 rounded">
                  <span className="fm-skeleton-line" style={{ display: 'inline-block', verticalAlign: 'middle', width: '2.2em', height: '1em' }} />{'​'}
                </span>
                <span className="text-[11.5px]">
                  <span className="fm-skeleton-line" style={{ display: 'inline-block', verticalAlign: 'middle', width: '7em', height: '0.75em' }} />{'​'}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
      {loading && items.length > 0 && (
        <p role="status" className="flex items-center justify-center gap-1.5 text-xs text-[var(--tx3)] py-2">
          <UiIcon icon={STATUS_ICONS.running} size="xs" />
          正在刷新版本历史…
        </p>
      )}
      {loadError && !loading && (
        <p role="alert" className="flex items-center justify-center gap-1.5 text-xs text-[var(--bad)] py-3">
          <UiIcon icon={STATUS_ICONS.failed} size="xs" className="shrink-0" />
          读取失败：{loadError}
        </p>
      )}

      {!loading && !loadError && items.length === 0 && (
        <div className="wb-history-empty">
          <strong>暂无历史版本</strong>
          <p>第一版成片生成后，可以在这里回看视频、对比不同版本。</p>
        </div>
      )}

      <div className="flex flex-col gap-1 mt-2">
        {items.map((item) => {
          const isCurrent = item.version === currentVersion
          const isViewing = viewedVersion !== undefined ? item.version === viewedVersion : isCurrent
          const isSelectedForCompare = compareSelection.includes(item.version)
          const isConfirming = confirming === item.version
          const sourceProject = 'kind' in item.film && item.film.kind === 'project-render'
          const canRestore = !sourceProject || ('sourceSnapshot' in item.film && !!item.film.sourceSnapshot)
          const currentItem = items.find((it) => it.version === currentVersion)
          const canCompareWithCurrent = !isCurrent && !!item.artifactPath && !!currentItem?.artifactPath
          const title = cleanCreativeTitle(item.editSummary, item.prompt, item.version)

          return (
            <div key={item.version} className="wb-version-row" data-viewing={isViewing || undefined} data-selected={isSelectedForCompare || undefined}>
              <div className="wb-version-line">
                <Button type="button" variant="ghost" className="wb-version-preview" disabled={!item.artifactPath || !onView}
                        aria-current={isViewing || undefined} title={item.artifactPath ? title : '此版本没有可播放的成片'}
                        onClick={() => onView?.(versionVisual(projectId, item))}>
                  <span className="wb-version-index">v{item.version}</span>
                  <span className="wb-version-description">
                    <strong>{title}</strong>
                    <span><time dateTime={item.createdAt}>{when(item.createdAt)}</time>
                      {isCurrent ? ' · 当前版本' : isViewing ? ' · 正在查看' : ''}
                      {item.source === 'restore' && item.fromVersion && ` · 恢复自 v${item.fromVersion}`}
                    </span>
                  </span>
                </Button>
                <div className="wb-version-actions">
                  {onCompare && item.artifactPath && items.length > 1 && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className={`p-1 rounded transition-colors ${
                            isSelectedForCompare ? 'text-[var(--acc-tx)]' : 'text-[var(--tx3)] hover:text-[var(--tx)]'
                          }`}
                          onClick={(e) => {
                            e.stopPropagation()
                            toggleCompare(item.version)
                          }}
                          aria-pressed={isSelectedForCompare}
                          aria-label={isSelectedForCompare ? '取消对比' : '勾选对比'}
                        >
                          <UiIcon icon={isSelectedForCompare ? SemIcons.checkSquare : SemIcons.square} size="xs" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {isSelectedForCompare ? '已选为对比基准，点击取消' : '勾选此版加入两版对比'}
                      </TooltipContent>
                    </Tooltip>
                  )}

                  {canCompareWithCurrent && onCompare && currentItem && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="p-1 rounded text-[var(--tx3)] hover:text-[var(--acc-tx)] transition-colors"
                          onClick={(e) => {
                            e.stopPropagation()
                            onCompare(versionVisual(projectId, item), versionVisual(projectId, currentItem))
                          }}
                          aria-label="与当前版本对比"
                        >
                          <UiIcon icon={SemIcons.swap} size="xs" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        与当前版本 (v{currentItem.version}) 对比
                      </TooltipContent>
                    </Tooltip>
                  )}

                  {!isCurrent && canRestore && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="p-1 rounded text-[var(--tx3)] hover:text-[var(--tx)] transition-colors"
                          aria-label="更多操作"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <UiIcon icon={SemIcons.more} size="xs" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="text-xs">
                        <DropdownMenuItem
                          className="text-[var(--warn)] focus:text-[var(--warn)] focus:bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation()
                            clearFailure()
                            setConfirming(item.version)
                          }}
                        >
                          <span>恢复工程到此版本 (v{item.version})</span>
                        </DropdownMenuItem>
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

              {/* 恢复确认浮层 */}
              {isConfirming && (
                <div
                  className="mt-2 p-2.5 rounded-lg bg-[var(--hole)] border border-[var(--line)] text-xs flex flex-col gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-1.5 text-[var(--warn)] font-medium">
                    <UiIcon icon={SemIcons.warning} size="xs" />
                    <span>确认恢复到此版本？</span>
                  </div>
                  <p className="text-[11px] text-[var(--tx2)] leading-relaxed">
                    将以 v{item.version} 的工程内容创建新版本继续编辑。
                  </p>
                  <div className="flex items-center justify-end gap-2 mt-1">
                    <button
                      type="button"
                      className="px-2 py-0.5 rounded text-xs text-[var(--tx3)] hover:text-[var(--tx)]"
                      onClick={() => setConfirming(null)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="px-3 py-1 rounded bg-[var(--acc)] text-[var(--acc-ink)] font-medium text-xs hover:brightness-110 transition-colors inline-flex items-center gap-1.5"
                      disabled={restoring !== null}
                      onClick={async () => {
                        const ok = await restore(item.version, currentVersion || undefined)
                        setConfirming(null)
                        if (ok && onClose) onClose()
                      }}
                    >
                      {restoring === item.version && <UiIcon icon={STATUS_ICONS.running} size="xs" />}
                      {restoring === item.version ? '恢复中…' : '确认恢复'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function FailureNotice({ failure, onDismiss }: { failure: { reason?: string; message: string } | string; onDismiss: () => void }) {
  const msg = typeof failure === 'string' ? failure : failure.message
  return (
    <div className="p-2.5 rounded-lg bg-[color-mix(in_srgb,var(--bad)_12%,transparent)] border border-[color-mix(in_srgb,var(--bad)_25%,transparent)] text-xs text-[var(--bad)] flex items-center justify-between gap-2 mt-2" role="alert">
      <span className="flex items-center gap-1.5 min-w-0">
        <UiIcon icon={STATUS_ICONS.failed} size="xs" className="shrink-0" />
        <span>{msg}</span>
      </span>
      <button type="button" onClick={onDismiss} aria-label="关闭" className="shrink-0 p-0.5 rounded inline-flex items-center justify-center opacity-70 hover:opacity-100">
        <UiIcon icon={SemIcons.close} size="xs" />
      </button>
    </div>
  )
}
