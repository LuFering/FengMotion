import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { DialogContent } from '@/shared/ui/dialog'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { FX_EXEC_TYPES, type FxTechnique } from '@/features/fx/model/fxTechniques'
import type { FxLibState } from '@/features/fx/model/fxLibraryStore'
import { detailEyebrow, detailTitle, shortSourceUrl, sourceCategory, splitIntent, splitSteps } from '@/features/fx/model/fxDisplay'
import { resolvePoster, type OriginalPosterMap } from '@/features/fx/components/fxPoster'
import { originalSceneLoader } from '@/features/fx/components/fxOriginalRegistry'
import { FxRenderStatus } from '@/features/fx/components/FxRenderStatus'
import { previewFileUrl } from '@/features/fx/services/fxPreviewService'
import type { FxPreviews } from '@/features/fx/hooks/useFxPreviews'

export interface FxDetailDialogProps {
  /** 与卡片同一个「加入待发送」，同一去重规则 */
  addFxToPending: (list: FxTechnique[]) => void
  fxInPending: (id: string) => boolean
  /** 当前墙的可见顺序，上一条/下一条照它走（契约 §6） */
  wall: FxTechnique[]
  closeDrawer: () => void
  closeRef: React.RefObject<HTMLButtonElement | null>
  copied: 'idle' | 'ok' | 'fail'
  copyRecipe: () => Promise<void>
  current: FxTechnique | null
  lib: FxLibState
  modalRef: React.RefObject<HTMLDivElement | null>
  openDrawer: (id: string) => void
  /** 原始场景封面清单：详情与卡片用同一张画面 */
  originalPosters: OriginalPosterMap
  playing: boolean
  /** 后台渲染的预览视频状态：原始场景在这里播渲染好的视频，没有时可点「生成预览」 */
  previews: FxPreviews
  setPlayingId: React.Dispatch<React.SetStateAction<string | null>>
  setWorkflowFor: React.Dispatch<React.SetStateAction<FxTechnique | null>>
  techniques: FxTechnique[]
  toggleFavorite: (id: string) => void
}

/**
 * 技法详情弹窗（2026-11-25 改版）：左栏深色舞台放画面与播放条，右栏是信息。
 * 右栏分三段：标题区固定（类型 · 细分类、翻页、收藏、关闭、名称）→ 正文滚动 → 操作区固定在底部。
 * 弹窗尺寸由左栏 16:9 画面推出并固定，翻页时按钮位置不动。
 */
export function FxDetailDialog({ addFxToPending, fxInPending, wall, closeDrawer, closeRef, copied, copyRecipe, current, lib, modalRef, openDrawer, originalPosters, playing, previews, setPlayingId, setWorkflowFor, techniques, toggleFavorite }: FxDetailDialogProps) {
  const poster = current ? resolvePoster(current, originalPosters) : ''
  /* 原始场景：有渲染好的视频就当动作预览播；stale（源码改过）时旧视频照常可播 */
  const hasOriginal = Boolean(current && originalSceneLoader(current.sourceProject, current.sourcePath))
  const previewItem = hasOriginal ? previews.itemFor(current?.sourceProject, current?.sourcePath) : null
  const videoSrc = current?.previewVideo ?? previewFileUrl(previewItem?.file)
  const rendering = previewItem?.state === 'queued' || previewItem?.state === 'rendering'
  /* 渲染服务整体不可用（快照 available=false）：「生成预览」点了也不会排队，按钮置灰并写明原因 */
  const renderUnavailable = previews.snapshot?.available === false
  const unavailableReason = previews.snapshot?.unavailableReason || previews.error || '预览渲染未接入'
  /* 视频地址加载失败：按「条目 + 地址」记，换条目或拿到新文件后自动清掉，不会串到别的技法 */
  const mediaKey = current ? `${current.id}|${videoSrc ?? ''}` : ''
  const [videoFailedKey, setVideoFailedKey] = useState<string | null>(null)
  const videoFailed = Boolean(videoSrc) && videoFailedKey === mediaKey
  const subCategory = current ? sourceCategory(current) : null
  /* 标题与卡片同名；步骤 / 说明里混进来的源码元数据挪到技术细节 */
  const head = current ? detailTitle(current) : null
  const eyebrow = current ? detailEyebrow(current) : ''
  const split = current ? splitSteps(current.steps) : { steps: [], tech: [] }
  const intent = splitIntent(current?.intent)
  const added = current ? fxInPending(current.id) : false
  const fav = current ? lib.favorites.includes(current.id) : false
  const related = current
    ? [...new Set([...current.related, ...current.alternatives])]
        .map((id) => techniques.find((t) => t.id === id))
        .filter((t): t is FxTechnique => Boolean(t))
    : []
  /* 正文不超过一节时，技术细节默认展开：右栏不留大块空白，动效参数这类信息也直接可见 */
  const sectionCount = [
    (current?.scenes.length ?? 0) + (current?.antiScenes.length ?? 0), split.steps.length,
    current?.params.length ?? 0, current?.limitations.length ?? 0, related.length,
  ].filter((n) => n > 0).length
  /* 从「同类技法」跳进来的条目可能不在当前墙里：那时不显示计数与切换 */
  const idx = current ? wall.findIndex((t) => t.id === current.id) : -1
  const prev = idx > 0 ? wall[idx - 1] : null
  const next = idx >= 0 && idx < wall.length - 1 ? wall[idx + 1] : null
  const bodyRef = useRef<HTMLDivElement>(null)

  /* 换条目时正文回到顶部，否则会停在上一条滚到的位置 */
  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }) }, [current?.id])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const el = e.target as HTMLElement
    if (el.closest('input, textarea, select, [contenteditable="true"], [role="menu"]')) return
    if (e.key === 'ArrowLeft' && prev) { e.preventDefault(); openDrawer(prev.id) }
    if (e.key === 'ArrowRight' && next) { e.preventDefault(); openDrawer(next.id) }
  }

  const closeButton = (
    <button ref={closeRef} type="button" className="fxd-iconbtn" onClick={closeDrawer} aria-label="关闭技法详情" title="关闭（Esc）">
      <UiIcon icon={SemIcons.close} size="sm" aria-hidden="true" />
    </button>
  )

  return (
    <DialogContent className="fx-modal" showCloseButton={false} onOpenAutoFocus={event => {
      if (closeRef.current) { event.preventDefault(); closeRef.current.focus({ preventScroll: true }) }
    }} onKeyDown={onKeyDown}>
      {!current && <div className="fxd-orphan-close">{closeButton}</div>}
      {current && head && (
        /* display:contents：两栏直接落到弹窗网格上，ref 仍指向这一层 */
        <div ref={modalRef} className="fxd-layout">
          {/* ── 左栏：舞台 ── */}
          <div className="fxd-stage">
            <div className="fxd-media">
              {poster
                ? <img src={poster} alt="" onError={(e) => e.currentTarget.classList.add('is-broken')} />
                : !videoSrc ? <div className="fxd-empty"><span>暂无预览</span>{current.previewNote && <span className="fxd-empty-note">{current.previewNote}</span>}</div> : null}
              {videoSrc && (
                <video
                  key={`${current.id}|${videoSrc}`}
                  src={videoSrc}
                  poster={poster || undefined}
                  muted
                  loop
                  playsInline
                  autoPlay={playing}
                  ref={(video) => {
                    if (!video) return
                    if (playing) void video.play().catch(() => undefined)
                    else video.pause()
                  }}
                  onLoadedMetadata={(event) => {
                    if (!playing && !poster) event.currentTarget.currentTime = Math.min(1.5, event.currentTarget.duration / 2)
                  }}
                  onError={() => { setVideoFailedKey(mediaKey); setPlayingId(null) }}
                />
              )}
            </div>
            {/* 播放条：控件不压画面。没有动作预览时如实写明，不放一个点了没反应的按钮 */}
            <div className="fxd-bar">
              {videoSrc && videoFailed ? (
                /* 视频加载失败：如实写出来并给重试，不再静默停掉（用户以为按钮没反应） */
                <>
                  <button type="button" className="fxd-play" onClick={() => { setVideoFailedKey(null); setPlayingId(current.id) }}>
                    重试播放
                  </button>
                  <span className="fxd-bar-err" role="status">
                    {hasOriginal ? '动作预览加载失败，可重试；仍失败时可在页头「生成预览」重新渲染' : '动作预览加载失败，可重试'}
                  </span>
                </>
              ) : videoSrc ? (
                <button type="button" className="fxd-play" aria-pressed={playing}
                        onClick={() => setPlayingId((p) => (p === current.id ? null : current.id))}>
                  <UiIcon icon={playing ? SemIcons.pause : SemIcons.play} size="sm" aria-hidden="true" />
                  {playing ? '暂停' : '播放动作'}
                </button>
              ) : hasOriginal && current.sourceProject && current.sourcePath ? (
                rendering ? <FxRenderStatus item={previewItem} /> : (
                  <>
                    <button type="button" className="fxd-play" disabled={renderUnavailable}
                            title={renderUnavailable ? unavailableReason : '把原始源码渲染成预览视频，排在队列最前'}
                            onClick={() => void previews.request({ project: current.sourceProject!, path: current.sourcePath! })}>
                      {previewItem?.state === 'failed' ? '重新生成预览' : '生成预览'}
                    </button>
                    {/* 原因直接写在按钮旁：只放进 title 时用户看不到为什么失败、能不能再试 */}
                    {renderUnavailable ? (
                      <span className="fxd-bar-err" role="status" title={unavailableReason}>暂不能生成：{unavailableReason}</span>
                    ) : previewItem?.state === 'failed' ? (
                      <span className="fxd-bar-err" role="status" title={previewItem.error ?? undefined}>
                        上次生成失败{previewItem.error ? `：${previewItem.error}` : ''}，可重试
                      </span>
                    ) : null}
                  </>
                )
              ) : (
                /* 没有封面时舞台已写「暂无预览」，底栏不再说第二遍 */
                poster ? <span className="fxd-bar-note">只有封面，暂无动作预览</span> : null
              )}
              {current.previewCaption && <span className="fxd-caption" title={current.previewCaption}>{current.previewCaption}</span>}
            </div>
          </div>

          {/* ── 右栏：信息 ── */}
          <section className="fxd-panel" aria-labelledby="fx-drawer-title">
            <header className="fxd-head">
              <div className="fxd-topline">
                <span className="fxd-eyebrow">{eyebrow}</span>
                <div className="fxd-tools">
                  {idx >= 0 && wall.length > 1 && (
                    <div className="fx-modal-nav" role="group" aria-label="切换技法">
                      <button type="button" className="fx-modal-navbtn" disabled={!prev} onClick={() => prev && openDrawer(prev.id)}
                              aria-label={prev ? `上一条：${prev.name}` : '已是第一条'} title="上一条（←）">
                        <UiIcon icon={SemIcons.chevronLeft} size="sm" aria-hidden="true" />
                      </button>
                      <span className="fx-modal-count" aria-live="polite">{idx + 1} / {wall.length}</span>
                      <button type="button" className="fx-modal-navbtn" disabled={!next} onClick={() => next && openDrawer(next.id)}
                              aria-label={next ? `下一条：${next.name}` : '已是最后一条'} title="下一条（→）">
                        <UiIcon icon={SemIcons.chevronRight} size="sm" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  <button type="button" className="fxd-iconbtn" aria-pressed={fav} onClick={() => toggleFavorite(current.id)}
                          aria-label={fav ? '取消收藏' : '收藏'} title={fav ? '已收藏，点击取消' : '收藏'}>
                    <UiIcon icon={SemIcons.star} size="sm" fill={fav ? 'currentColor' : 'none'} aria-hidden="true" />
                  </button>
                  {closeButton}
                </div>
              </div>
              <h2 id="fx-drawer-title" className="fxd-title" title={current.name}>{head.title}</h2>
              <div className="fxd-subline">
                {head.sub && <span className="fxd-sub">{head.sub}</span>}
                {/* 能否一键运行：名字旁边就交代，免得读完才发现用不了 */}
                <span className={`fxd-mode fx-cap-${current.execType}`} title={FX_EXEC_TYPES[current.execType].hint}>{current.execLabel}</span>
              </div>
            </header>

            <div className="fxd-body" ref={bodyRef}>
              {intent.intent && <p className="fxd-intent">{intent.intent}</p>}

              {(current.scenes.length > 0 || current.antiScenes.length > 0) && (
                <section className="fxm-sec">
                  <h3 className="fxm-label">用在哪</h3>
                  <dl className="fxd-uses">
                    {current.scenes.length > 0 && <><dt>适合</dt><dd>{current.scenes.join('、')}</dd></>}
                    {current.antiScenes.length > 0 && <><dt>不适合</dt><dd>{current.antiScenes.join('、')}</dd></>}
                  </dl>
                </section>
              )}

              {split.steps.length > 0 && (
                <section className="fxm-sec">
                  <h3 className="fxm-label">怎么做</h3>
                  <ol className="fxm-steps">
                    {split.steps.map((step, i) => (
                      <li key={i}><span className="fxm-stepno num">{i + 1}</span><span>{step}</span></li>
                    ))}
                  </ol>
                </section>
              )}

              {current.params.length > 0 && (
                <section className="fxm-sec">
                  <h3 className="fxm-label">参数</h3>
                  <ul className="fxm-params">
                    {current.params.map((param) => (
                      <li key={param.key}>
                        <span className="fxm-param-label">{param.label}</span>
                        <b className="num">{param.value}</b>
                        {param.hint && <em title={param.hint}>{param.hint}</em>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* 限制与失败：「用了会踩坑」的预警，属于主信息，不折叠 */}
              {current.limitations.length > 0 && (
                <section className="fxm-sec">
                  <h3 className="fxm-label">注意</h3>
                  <ul className="fxm-warns">
                    {current.limitations.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                  {current.failures.length > 0 && (
                    <ul className="fxm-warns fxm-warns-sub">
                      {current.failures.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  )}
                </section>
              )}

              {related.length > 0 && (
                <section className="fxm-sec">
                  <h3 className="fxm-label">同类技法</h3>
                  <div className="fxm-related">
                    {related.map((rel) => (
                      <button key={rel.id} type="button" className="fx-relchip" title={rel.name} onClick={() => openDrawer(rel.id)}>
                        {detailTitle(rel).title}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* 技术细节：「要不要用 / 出了事查」的信息，正文多时折起来；key 让每条重新按默认展开状态 */}
              <details key={current.id} className="fxm-details" open={sectionCount <= 1}>
                <summary>技术细节</summary>
                <dl className="fx-io">
                  {subCategory && <div><dt>来源分类</dt><dd>{subCategory}</dd></div>}
                  <div><dt>实现</dt><dd>{current.implLabel}</dd></div>
                  <div><dt>复杂度</dt><dd className="num">{current.complexity} / 5</dd></div>
                  {intent.tech && <div><dt>动效参数</dt><dd>{intent.tech}</dd></div>}
                  {split.tech.map((row) => (
                    <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>
                  ))}
                  {current.inputRequirement && <div><dt>输入</dt><dd>{current.inputRequirement}</dd></div>}
                  {current.output && <div><dt>输出</dt><dd>{current.output}</dd></div>}
                  {current.dependencies.length > 0 && <div><dt>依赖</dt><dd>{current.dependencies.join('；')}</dd></div>}
                  {current.compatibility.length > 0 && <div><dt>兼容</dt><dd>{current.compatibility.join('；')}</dd></div>}
                  {current.sourceProject && <div><dt>来源</dt><dd>{current.sourceProject}</dd></div>}
                  {current.sourceUrl && (
                    <div><dt>链接</dt><dd><a href={current.sourceUrl} target="_blank" rel="noreferrer" title={current.sourceUrl}>{shortSourceUrl(current.sourceUrl)}</a></dd></div>
                  )}
                  {current.licenseCode && <div><dt>代码许可</dt><dd>{current.licenseCode}</dd></div>}
                  {current.licensePreview && <div><dt>预览许可</dt><dd>{current.licensePreview}</dd></div>}
                  <div><dt>版本</dt><dd className="num">v{current.version}</dd></div>
                </dl>
                {current.attribution && <p className="fxm-note">{current.attribution}</p>}
                {/* 有源码不等于能一键跑 —— 这句必须留，否则用户会以为点了就生成 */}
                {current.sourceKind === 'kit' ? (
                  <p className="fxm-note">这是 @fengmotion/kit v2 参数组件。加入待发送后，由 AI 结合项目素材和时序使用；预览展示示例参数，不代表已应用或已完成整片。</p>
                ) : current.sourceKind && current.sourceKind !== 'builtin' && (
                  <p className="fxm-note">该条目仅提供说明与源码参考，尚未接入执行适配器，不能一键运行。</p>
                )}
              </details>
            </div>

            {/* 操作区固定在右栏底部：正文怎么滚都能直接拿走 */}
            <footer className="fxd-foot">
              <button type="button" className="fx-btn is-primary" disabled={added} onClick={() => addFxToPending([current])}>
                <UiIcon icon={added ? SemIcons.check : SemIcons.plus} size="sm" aria-hidden="true" />
                {added ? '已在待发送' : '加入待发送'}
              </button>
              <button type="button" className="fx-btn" onClick={copyRecipe}>
                <UiIcon icon={copied === 'ok' ? SemIcons.check : SemIcons.copy} size="sm" aria-hidden="true" />
                {copied === 'ok' ? '已复制' : copied === 'fail' ? '复制失败' : '复制配方'}
              </button>
              <button type="button" className="fx-btn" onClick={() => setWorkflowFor(current)}>
                <UiIcon icon={SemIcons.workflow} size="sm" aria-hidden="true" />
                用于工作流
              </button>
            </footer>
          </section>
        </div>
      )}
    </DialogContent>
  )
}
