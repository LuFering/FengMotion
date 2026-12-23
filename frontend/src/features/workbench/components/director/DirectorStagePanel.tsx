import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useMemo, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { AgentReference } from '@/api/studioApi'
import { skillWorkflowArtifactUrl, type SkillWorkflowArtifact } from '@/api/skillWorkflow'
import { isSupportedUploadAttachment, uploadPurposeOf } from '@/features/chat/model/sendRequest'
import {
  artifactPreviewKind,
  defaultNextInstruction,
  isOptionalSourceStep,
} from '@/features/workflow/model/sourceSkillWorkflow'
import { sourceOutputLabel, sourceStepTitle } from '@/features/workflow/model/sourceStepPresentation'
import type { ProgressFrameGalleryItem } from '@/features/workbench/components/MonitorStageEmpty'
import type { WorkbenchDirectorFlow } from '@/features/workbench/hooks/stage/useWorkbenchDirectorFlow'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import '@/features/workbench/styles/workbench-director.css'

interface StagedUpload {
  id: string
  name: string
  fileId: string
  mimeType?: string
  purpose: 'audio' | 'visual' | 'information' | 'reference'
}

const INTERNAL_CODE_EXTS = new Set([
  '.json', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.html', '.htm', '.css', '.scss', '.sh', '.py', '.java',
  '.yml', '.yaml', '.toml', '.lock',
])

function isInternalCodeArtifact(path: string): boolean {
  const lower = path.toLowerCase()
  const dot = lower.lastIndexOf('.')
  return dot >= 0 && INTERNAL_CODE_EXTS.has(lower.slice(dot))
}

function isTextPreviewable(path: string): boolean {
  const lower = path.toLowerCase()
  return lower.endsWith('.md') || lower.endsWith('.txt') || lower.endsWith('.json') || lower.endsWith('.srt') || lower.endsWith('.lrc')
}

function shortArtifactName(path: string): string {
  const base = path.split('/').pop() || path
  return base.length > 26 ? `${base.slice(0, 23)}…` : base
}

/**
 * 工作台主舞台内的「导演审看与拍板面」：
 * - 运行中：全画幅展示后端实时推流的角色表 / 场景样图与底部缩略胶片条；
 * - 待拍板（awaiting_confirmation）：高清全画幅展示本步产出的图像/视频/文档，底部固定「满意，进入下一步 / 提意见重做本步」拍板栏；
 * - 待开始 / 待补充 / 失败：直接在本舞台附素材、填意见并运行或跳过可选步骤，绝不迫使用户跳去另一个页面。
 */
export function DirectorStagePanel({
  projectId,
  flow,
  progressFrame,
  progressFrames,
  hasLiveOrFilm = false,
  onOpenLive,
  onExportMp4,
  renderBusy,
}: {
  projectId: string
  flow: WorkbenchDirectorFlow
  progressFrame?: { url: string; caption: string } | null
  progressFrames?: ProgressFrameGalleryItem[]
  hasLiveOrFilm?: boolean
  onOpenLive: () => void
  onExportMp4: () => void
  renderBusy: boolean
}) {
  const state = flow.state
  const step = flow.selectedStep
  const stepIndex = flow.selectedIndex
  const [selectedArtifactPath, setSelectedArtifactPath] = useState<string | null>(null)
  const [selectedLiveKey, setSelectedLiveKey] = useState<string | null>(null)
  const [critiqueOpen, setCritiqueOpen] = useState(false)
  const [note, setNote] = useState('')
  const [uploads, setUploads] = useState<StagedUpload[]>([])
  const [uploading, setUploading] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const artifacts = useMemo(() => step?.artifacts ?? [], [step?.artifacts])
  const prioritizedArtifacts = useMemo(() => {
    const score = (a: SkillWorkflowArtifact) => {
      const k = artifactPreviewKind(a.path)
      if (k === 'image') return 0
      if (k === 'video') return 1
      if (k === 'audio') return 2
      if (isTextPreviewable(a.path) && !isInternalCodeArtifact(a.path)) return 3
      if (isTextPreviewable(a.path)) return 4
      return 5
    }
    return [...artifacts].sort((a, b) => score(a) - score(b))
  }, [artifacts])

  // 舞台只面向创作者展示可视成果（样图/视频）；无可视成果时再回退到可读文稿/音频，绝不把内部 js/html/json 摊成一堆“文档”灰框
  const visualArtifacts = useMemo(
    () => prioritizedArtifacts.filter((a) => {
      const k = artifactPreviewKind(a.path)
      return k === 'image' || k === 'video'
    }),
    [prioritizedArtifacts],
  )
  const displayArtifacts = useMemo(() => {
    if (visualArtifacts.length > 0) return visualArtifacts
    const readable = prioritizedArtifacts.filter((a) => {
      const k = artifactPreviewKind(a.path)
      return k === 'audio' || (isTextPreviewable(a.path) && !isInternalCodeArtifact(a.path))
    })
    return readable.length > 0 ? readable : prioritizedArtifacts
  }, [visualArtifacts, prioritizedArtifacts])

  const activeArtifact = useMemo(() => {
    if (!displayArtifacts.length) return null
    if (selectedArtifactPath) {
      const hit = displayArtifacts.find((a) => a.path === selectedArtifactPath)
      if (hit) return hit
    }
    return displayArtifacts[0]
  }, [displayArtifacts, selectedArtifactPath])

  if (!state || !step) return null

  const title = sourceStepTitle(step.title)
  const prevBlocked = stepIndex > 0 && state.steps.slice(0, stepIndex).some((s) => s.status !== 'completed')
  const isRunning = step.status === 'running'
  const anyRunning = Boolean(state.activeRequestId) || state.steps.some((s) => s.status === 'running')
  const optional = isOptionalSourceStep(step)
  const allCompleted = state.steps.every((s) => s.status === 'completed')

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    setLocalError(null)
    try {
      for (const file of Array.from(files)) {
        if (!isSupportedUploadAttachment({ name: file.name, mimeType: file.type })) {
          setLocalError(`不支持的文件格式：${file.name}`)
          continue
        }
        const uploaded = await studioHttpApi().chat.uploadAttachment(file)
        const mimeType = uploaded.mimeType || file.type
        const purpose = uploadPurposeOf({ name: file.name, mimeType })
        setUploads((prev) => [...prev, {
          id: `upload:${uploaded.fileId}`,
          name: file.name,
          fileId: uploaded.fileId,
          mimeType,
          purpose,
        }])
      }
    } catch (e) {
      setLocalError(e instanceof Error && e.message.trim() ? e.message.trim() : '文件上传失败，请重新选择文件。')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const buildReferences = (): AgentReference[] => uploads.map((u) => ({
    id: u.id,
    role: 'context',
    kind: 'upload',
    fileId: u.fileId,
    name: u.name,
    purpose: u.purpose,
    label: u.name,
    ...(u.mimeType ? { mimeType: u.mimeType } : {}),
  }))

  const handleRun = async (overrideText?: string) => {
    const text = (overrideText ?? note).trim() || defaultNextInstruction(stepIndex)
    const ok = await flow.runStep(step.id, text, buildReferences())
    if (ok) {
      setNote('')
      setUploads([])
      setCritiqueOpen(false)
    }
  }

  const liveFrames = progressFrames ?? []
  const pickedLive = selectedLiveKey ? liveFrames.find((f) => f.key === selectedLiveKey) ?? null : null
  const activeLive = pickedLive ? { url: pickedLive.url, caption: pickedLive.caption } : progressFrame ?? null

  const activeKind = activeArtifact ? artifactPreviewKind(activeArtifact.path) : null
  const activeUrl = activeArtifact ? skillWorkflowArtifactUrl(projectId, step.id, activeArtifact.path) : null

  // 紧凑缩略图 / 文档切换器：内联放进底部单行拍板栏左侧，不再额外占一整行高
  const renderSwitcher = () => {
    if (isRunning && liveFrames.length > 1) {
      return (
        <div className="wb-director-strip" role="listbox" aria-label="本步实时生成画面">
          {liveFrames.map((f, idx) => {
            const selected = pickedLive ? f.key === pickedLive.key : idx === 0
            return (
              <button
                key={f.key}
                type="button"
                role="option"
                aria-selected={selected}
                aria-label={idx === 0 ? `最新 · ${f.shortLabel}` : f.shortLabel}
                title={idx === 0 ? `最新 · ${f.shortLabel}` : f.shortLabel}
                className="wb-director-thumb"
                onClick={() => setSelectedLiveKey(idx === 0 ? null : f.key)}
              >
                <span className="wb-director-thumb-img"><img src={f.url} alt="" draggable={false} /></span>
              </button>
            )
          })}
        </div>
      )
    }
    if (!isRunning && visualArtifacts.length > 1) {
      return (
        <div className="wb-director-strip" role="listbox" aria-label="本步产出画面">
          {visualArtifacts.map((art) => {
            const kind = artifactPreviewKind(art.path)
            const selected = activeArtifact?.path === art.path
            const url = skillWorkflowArtifactUrl(projectId, step.id, art.path)
            return (
              <button
                key={art.path}
                type="button"
                role="option"
                aria-selected={selected}
                aria-label={shortArtifactName(art.path)}
                title={art.path}
                className="wb-director-thumb"
                onClick={() => setSelectedArtifactPath(art.path)}
              >
                <span className="wb-director-thumb-img">
                  {kind === 'image' ? (
                    <img src={url} alt="" draggable={false} />
                  ) : (
                    <span className="wb-director-thumb-file">视频</span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )
    }
    if (!isRunning && visualArtifacts.length === 0 && displayArtifacts.length > 1) {
      return (
        <div className="wb-director-doc-tabs" role="tablist" aria-label="本步可读产物">
          {displayArtifacts.map((art) => {
            const selected = activeArtifact?.path === art.path
            return (
              <button
                key={art.path}
                type="button"
                role="tab"
                aria-selected={selected}
                title={art.path}
                className="wb-director-doc-tab"
                onClick={() => setSelectedArtifactPath(art.path)}
              >
                {shortArtifactName(art.path)}
              </button>
            )
          })}
        </div>
      )
    }
    return null
  }

  const switcher = renderSwitcher()
  const activeVisualCaption = !isRunning && activeArtifact && (activeKind === 'image' || activeKind === 'video')
    ? shortArtifactName(activeArtifact.path)
    : null

  return (
    <div className="wb-director-stage" aria-live="polite">
      {/* ── 主视觉审看区（无嵌套卡片、全画幅焦点） ── */}
      <div className="wb-director-viewport">
        {isRunning ? (
          activeLive ? (
            <div className="wb-director-media-wrap">
              <img className="wb-director-media-img" src={activeLive.url} alt={activeLive.caption} draggable={false} />
              <span className="wb-director-media-badge">
                {pickedLive ? activeLive.caption : `制作中 · ${activeLive.caption}`}
              </span>
            </div>
          ) : (
            <div className="wb-director-empty">
              <div className="wb-director-empty-inner">
                <span className="wb-director-pulse" aria-hidden="true" />
                <h2>正在执行第 {stepIndex + 1} 步：{title}</h2>
                <p>产出角色设定表、风格样图或场景截图后，会在这里实时显示。</p>
              </div>
            </div>
          )
        ) : activeArtifact && activeKind === 'image' && activeUrl ? (
          <div className="wb-director-media-wrap">
            <img className="wb-director-media-img" src={activeUrl} alt={activeArtifact.path} draggable={false} />
          </div>
        ) : activeArtifact && activeKind === 'video' && activeUrl ? (
          <div className="wb-director-media-wrap">
            <video className="wb-director-media-video" src={activeUrl} controls playsInline />
          </div>
        ) : activeArtifact && activeKind === 'audio' && activeUrl ? (
          <div className="wb-director-doc">
            <h2>{shortArtifactName(activeArtifact.path)}</h2>
            <audio className="wb-director-audio" src={activeUrl} controls />
            {step.message && <pre className="wb-director-doc-body">{step.message}</pre>}
          </div>
        ) : activeArtifact && activeUrl && isTextPreviewable(activeArtifact.path) ? (
          <DirectorTextPreview key={JSON.stringify([activeUrl, state.revision])}
            path={activeArtifact.path} url={activeUrl} />
        ) : step.message ? (
          <div className="wb-director-doc">
            <div className="wb-director-doc-head">
              <h2>第 {stepIndex + 1} 步 · {title}</h2>
              <span className="wb-director-doc-meta">{step.status === 'failed' ? '执行失败' : step.status === 'needs_input' ? '需要补充' : '本步说明'}</span>
            </div>
            <pre className="wb-director-doc-body">{step.message}</pre>
          </div>
        ) : (
          <div className="wb-director-empty">
            <div className="wb-director-empty-inner">
              <h2>第 {stepIndex + 1} 步：{title}</h2>
              <p className="wb-director-empty-desc">
                {step.checkpoint
                  ? '完成后会在这里停下，等你确认画面再继续下一步。'
                  : '运行本步产出阶段成果后继续推进。'}
              </p>
              {step.outputs.length > 0 && (
                <div className="wb-director-outputs">
                  {step.outputs.slice(0, 6).map((item) => (
                    <span key={item} className="wb-director-output-chip">{sourceOutputLabel(item)}</span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── 底部极简单行拍板栏（左侧可视缩略图切换，右侧直接动作；无冗余套话） ── */}
      <div className="wb-director-dock">
        {flow.refreshError && !flow.error && !localError && (
          <NoticeBanner tone="error" title="步骤状态未更新" body={flow.refreshError}
            action={{ label: '重试', icon: 'refresh', onClick: () => void flow.refresh() }} />
        )}
        {(flow.error || localError) && (
          <NoticeBanner tone="error" title="操作未完成" body={flow.error || localError}
            dismiss={{ label: '关闭', onClick: () => { flow.clearError(); setLocalError(null) } }} />
        )}

        {uploads.length > 0 && (
          <div className="wb-director-uploads">
            {uploads.map((u) => (
              <span key={u.id} className="wb-director-upload-chip">
                <span>{u.name}</span>
                <button type="button" aria-label={`移除 ${u.name}`} onClick={() => setUploads((prev) => prev.filter((x) => x.id !== u.id))}>
                  <UiIcon icon={SemIcons.close} size="xs" />
                </button>
              </span>
            ))}
          </div>
        )}

        {isRunning ? (
          <div className="wb-director-dock-row">
            {switcher}
            <div className="wb-director-dock-btns">
              <button type="button" className="wb-director-btn-secondary" disabled={flow.busy} onClick={() => void flow.cancelRunning()}>
                停止本步
              </button>
            </div>
          </div>
        ) : step.status === 'awaiting_confirmation' ? (
          <div className="wb-director-dock-stack">
            {critiqueOpen && (
              <div className="wb-director-input-row">
                <input
                  type="text"
                  className="wb-director-input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && note.trim()) void handleRun() }}
                  placeholder="说明哪里需要调整（例如：换冷色调、拉远人物构图）…"
                  autoFocus
                />
                <button type="button" className="wb-director-btn-primary" disabled={flow.busy || !note.trim()} onClick={() => void handleRun()}>
                  按意见重做
                </button>
              </div>
            )}
            <div className="wb-director-dock-row">
              <div className="wb-director-dock-left">
                {switcher}
                {activeVisualCaption && (
                  <span className="wb-director-dock-caption" title={activeArtifact?.path}>
                    {activeVisualCaption}
                  </span>
                )}
              </div>
              <div className="wb-director-dock-btns">
                <button type="button" className="wb-director-btn-secondary" disabled={flow.busy} onClick={() => setCritiqueOpen((v) => !v)}>
                  {critiqueOpen ? '取消' : '提意见重做'}
                </button>
                <button type="button" className="wb-director-btn-primary" disabled={flow.busy} onClick={() => void flow.confirmStep(step.id)}>
                  {flow.busy ? '确认中…' : '满意，进入下一步'}
                </button>
              </div>
            </div>
          </div>
        ) : step.status === 'completed' ? (
          <div className="wb-director-dock-stack">
            {critiqueOpen && (
              <div className="wb-director-input-row">
                <input
                  type="text"
                  className="wb-director-input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleRun() }}
                  placeholder="说明这一步要改成什么样子…"
                  autoFocus
                />
                <button type="button" className="wb-director-btn-primary" disabled={flow.busy || anyRunning} onClick={() => void handleRun()}>
                  重新运行
                </button>
              </div>
            )}
            <div className="wb-director-dock-row">
              <div className="wb-director-dock-left">
                {switcher}
                {step.skippedReason
                  ? <span className="wb-director-dock-note">已跳过：{step.skippedReason}</span>
                  : activeVisualCaption && (
                    <span className="wb-director-dock-caption" title={activeArtifact?.path}>
                      {activeVisualCaption}
                    </span>
                  )}
              </div>
              <div className="wb-director-dock-btns">
                <button type="button" className="wb-director-btn-secondary" disabled={flow.busy || anyRunning} onClick={() => setCritiqueOpen((v) => !v)}>
                  {critiqueOpen ? '取消' : '重做这一步'}
                </button>
                {allCompleted && state.canRender && (
                  <>
                    <button type="button" className="wb-director-btn-secondary" onClick={onOpenLive}>
                      看实时画面
                    </button>
                    <button type="button" className="wb-director-btn-primary" disabled={renderBusy} onClick={onExportMp4}>
                      {renderBusy ? '正在导出…' : '导出 MP4'}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="wb-director-dock-stack">
            {switcher}
            <div className="wb-director-input-row">
              <input
                ref={fileInputRef}
                type="file"
                className="sr-only"
                multiple
                accept="audio/*,video/*,image/*,.flac,.ogg,.aac,.srt,.lrc,.md,.txt"
                onChange={(e) => void handleUploadFiles(e.target.files)}
              />
              <button
                type="button"
                className="wb-director-btn-secondary"
                disabled={uploading || flow.busy || anyRunning}
                onClick={() => fileInputRef.current?.click()}
                title="上传音频、字幕、图片或资料"
              >
                {uploading ? '上传中…' : '附素材'}
              </button>
              <input
                type="text"
                className="wb-director-input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && !prevBlocked && !anyRunning) void handleRun() }}
                placeholder={step.status === 'needs_input'
                  ? '补充要求后继续本步…'
                  : `输入第 ${stepIndex + 1} 步要求（可留空直接运行）…`}
              />
              {optional && !prevBlocked && (
                <button type="button" className="wb-director-btn-secondary" disabled={flow.busy || anyRunning} onClick={() => void flow.skipStep(step.id)}>
                  跳过
                </button>
              )}
              {step.status === 'needs_input' && hasLiveOrFilm && (
                <button type="button" className="wb-director-btn-secondary" onClick={onOpenLive}>
                  看实时画面
                </button>
              )}
              <button
                type="button"
                className="wb-director-btn-primary"
                disabled={flow.busy || anyRunning || prevBlocked || uploading}
                onClick={() => void handleRun()}
                title={prevBlocked ? '请先完成并确认前面的步骤' : undefined}
              >
                {flow.busy
                  ? '启动中…'
                  : step.status === 'failed' || step.status === 'cancelled'
                    ? '重新运行'
                    : step.status === 'needs_input'
                      ? `继续第 ${stepIndex + 1} 步`
                      : `运行第 ${stepIndex + 1} 步`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}


/** 文稿按项目、步骤、产物及修订隔离，迟到的旧文件不会覆盖当前预览。 */
function DirectorTextPreview({ path, url }: { path: string; url: string }) {
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<{ attempt: number; body?: string; error?: string } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setPreview({ attempt, error: '读取超时，请稍后重试。' })
    }, 15000)
    void fetch(url, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error('文稿读取失败')
        return res.text()
      })
      .then((body) => {
        if (!controller.signal.aborted) setPreview({ attempt, body: body.slice(0, 12000) })
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreview({ attempt, error: '暂时无法读取文件，请检查本机服务后重试。' })
      })
      .finally(() => window.clearTimeout(timeout))
    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [attempt, url])
  return (
    <div className="wb-director-doc">
      <div className="wb-director-doc-head"><h2>{shortArtifactName(path)}</h2></div>
      {preview?.attempt !== attempt ? <p role="status">正在读取文稿…</p>
        : preview.error ? <NoticeBanner tone="error" title="文稿未载入" body={preview.error}
            action={{ label: '重试', icon: 'refresh', onClick: () => setAttempt(n => n + 1) }} />
          : <pre className="wb-director-doc-body">{preview.body?.trim() ? preview.body : '文稿内容为空'}</pre>}
    </div>
  )
}
