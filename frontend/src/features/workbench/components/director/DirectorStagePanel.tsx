import { useEffect, useMemo, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { AgentReference } from '@/api/studioApi'
import { skillWorkflowArtifactUrl, type SkillWorkflowArtifact } from '@/api/skillWorkflow'
import { isSupportedUploadAttachment, uploadPurposeOf } from '@/features/chat/model/sendRequest'
import {
  artifactPreviewKind,
  defaultNextInstruction,
  formatBytes,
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
  const [textPreview, setTextPreview] = useState<{ path: string; body: string } | null>(null)
  const [critiqueOpen, setCritiqueOpen] = useState(false)
  const [note, setNote] = useState('')
  const [uploads, setUploads] = useState<StagedUpload[]>([])
  const [uploading, setUploading] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // 切步时复位局部输入与审看选择
  useEffect(() => {
    setSelectedArtifactPath(null)
    setSelectedLiveKey(null)
    setCritiqueOpen(false)
    setNote('')
    setLocalError(null)
  }, [step?.id])

  const artifacts = useMemo(() => step?.artifacts ?? [], [step?.artifacts])
  const prioritizedArtifacts = useMemo(() => {
    const score = (a: SkillWorkflowArtifact) => {
      const k = artifactPreviewKind(a.path)
      if (k === 'image') return 0
      if (k === 'video') return 1
      if (k === 'audio') return 2
      if (isTextPreviewable(a.path)) return 3
      return 4
    }
    return [...artifacts].sort((a, b) => score(a) - score(b))
  }, [artifacts])

  const activeArtifact = useMemo(() => {
    if (!prioritizedArtifacts.length) return null
    if (selectedArtifactPath) {
      const hit = prioritizedArtifacts.find((a) => a.path === selectedArtifactPath)
      if (hit) return hit
    }
    return prioritizedArtifacts[0]
  }, [prioritizedArtifacts, selectedArtifactPath])

  // 当选中文本/Markdown 产物时安全读取只读原文预览
  useEffect(() => {
    if (!step || !activeArtifact || !isTextPreviewable(activeArtifact.path)) {
      setTextPreview(null)
      return
    }
    let alive = true
    const url = skillWorkflowArtifactUrl(projectId, step.id, activeArtifact.path)
    void fetch(url)
      .then((res) => (res.ok ? res.text() : ''))
      .then((body) => {
        if (alive && body) setTextPreview({ path: activeArtifact.path, body: body.slice(0, 12000) })
      })
      .catch(() => { if (alive) setTextPreview(null) })
    return () => { alive = false }
  }, [projectId, step?.id, activeArtifact])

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
      setLocalError(e instanceof Error ? e.message : '文件上传失败')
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

  return (
    <div className="wb-director-stage" aria-live="polite">
      {/* ── 主视觉审看区（无嵌套卡片、全画幅焦点） ── */}
      <div className="wb-director-viewport">
        {isRunning ? (
          activeLive ? (
            <div className="wb-director-media-wrap">
              <img className="wb-director-media-img" src={activeLive.url} alt={activeLive.caption} draggable={false} />
              <span className="wb-director-media-badge">
                {pickedLive ? `过程样图 · ${activeLive.caption}` : `正在制作 · ${activeLive.caption}`}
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
            <span className="wb-director-media-badge">
              {shortArtifactName(activeArtifact.path)} · {formatBytes(activeArtifact.sizeBytes)}
            </span>
          </div>
        ) : activeArtifact && activeKind === 'video' && activeUrl ? (
          <div className="wb-director-media-wrap">
            <video className="wb-director-media-video" src={activeUrl} controls playsInline />
            <span className="wb-director-media-badge">{shortArtifactName(activeArtifact.path)}</span>
          </div>
        ) : activeArtifact && activeKind === 'audio' && activeUrl ? (
          <div className="wb-director-doc">
            <h2>{shortArtifactName(activeArtifact.path)}</h2>
            <audio className="wb-director-audio" src={activeUrl} controls />
            {step.message && <pre className="wb-director-doc-body">{step.message}</pre>}
          </div>
        ) : textPreview ? (
          <div className="wb-director-doc">
            <div className="wb-director-doc-head">
              <h2>{shortArtifactName(textPreview.path)}</h2>
              <span className="wb-director-doc-meta num">{formatBytes(activeArtifact?.sizeBytes ?? 0)}</span>
            </div>
            <pre className="wb-director-doc-body">{textPreview.body}</pre>
          </div>
        ) : step.message ? (
          <div className="wb-director-doc">
            <div className="wb-director-doc-head">
              <h2>第 {stepIndex + 1} 步 · {title}</h2>
              <span className="wb-director-doc-meta">{step.status === 'failed' ? '执行失败' : step.status === 'needs_input' ? '需要你补充' : '本步说明'}</span>
            </div>
            <pre className="wb-director-doc-body">{step.message}</pre>
          </div>
        ) : (
          <div className="wb-director-empty">
            <div className="wb-director-empty-inner">
              <h2>第 {stepIndex + 1} 步：{title}</h2>
              <p className="wb-director-empty-desc">
                {step.checkpoint
                  ? '本步是视觉/方向确认点：运行完会停在这里把成果铺开给你审看，你满意拍板后才会推进下一步，不会直接盲渲整片。'
                  : '运行本步产出阶段文件后，继续推进下一步。'}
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

      {/* ── 多图 / 多产物切换胶片条（运行中用过程画廊，静止时用本步登记产物） ── */}
      {isRunning && liveFrames.length > 1 && (
        <div className="wb-director-strip" role="listbox" aria-label="本步实时生成画面">
          {liveFrames.map((f, idx) => {
            const selected = pickedLive ? f.key === pickedLive.key : idx === 0
            return (
              <button
                key={f.key}
                type="button"
                role="option"
                aria-selected={selected}
                className="wb-director-thumb"
                onClick={() => setSelectedLiveKey(idx === 0 ? null : f.key)}
              >
                <span className="wb-director-thumb-img"><img src={f.url} alt="" draggable={false} /></span>
                <span className="wb-director-thumb-name">{idx === 0 ? `最新 · ${f.shortLabel}` : f.shortLabel}</span>
              </button>
            )
          })}
        </div>
      )}

      {!isRunning && prioritizedArtifacts.length > 1 && (
        <div className="wb-director-strip" role="listbox" aria-label="本步产出列表">
          {prioritizedArtifacts.map((art) => {
            const kind = artifactPreviewKind(art.path)
            const selected = activeArtifact?.path === art.path
            const url = skillWorkflowArtifactUrl(projectId, step.id, art.path)
            return (
              <button
                key={art.path}
                type="button"
                role="option"
                aria-selected={selected}
                className="wb-director-thumb"
                onClick={() => setSelectedArtifactPath(art.path)}
                title={art.path}
              >
                <span className="wb-director-thumb-img">
                  {kind === 'image' ? (
                    <img src={url} alt="" draggable={false} />
                  ) : (
                    <span className="wb-director-thumb-file">{kind === 'video' ? '视频' : kind === 'audio' ? '音频' : '文档'}</span>
                  )}
                </span>
                <span className="wb-director-thumb-name">{shortArtifactName(art.path)}</span>
              </button>
            )
          })}
        </div>
      )}

      {/* ── 底部固定导演拍板栏 ── */}
      <div className="wb-director-dock">
        {(flow.error || localError) && (
          <div className="wb-director-error" role="alert">
            <span>{flow.error || localError}</span>
            <button type="button" onClick={() => { flow.clearError(); setLocalError(null) }}>关闭</button>
          </div>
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
            <span className="wb-director-dock-note">第 {stepIndex + 1} 步运行中，不设 20 分钟硬超时；随时可手动停止。</span>
            <button type="button" className="wb-director-btn-secondary" disabled={flow.busy} onClick={() => void flow.cancelRunning()}>
              停止本步
            </button>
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
                  placeholder="直接说哪里不满意（例如：人物不要大头娃娃，改剪影插画风、拉长身材比例）…"
                  autoFocus
                />
                <button type="button" className="wb-director-btn-primary" disabled={flow.busy || !note.trim()} onClick={() => void handleRun()}>
                  按意见重做
                </button>
              </div>
            )}
            <div className="wb-director-dock-row">
              <span className="wb-director-dock-note">
                {step.checkpoint ? '请审看上方成果：满意后才会继续下一步。' : '本步已产出成果，确认后推进下一步。'}
              </span>
              <div className="wb-director-dock-btns">
                <button type="button" className="wb-director-btn-secondary" disabled={flow.busy} onClick={() => setCritiqueOpen((v) => !v)}>
                  {critiqueOpen ? '取消修改' : '不满意，提意见重做'}
                </button>
                <button type="button" className="wb-director-btn-primary" disabled={flow.busy} onClick={() => void flow.confirmStep(step.id)}>
                  {flow.busy ? '确认中…' : '满意，进入下一步'}
                </button>
              </div>
            </div>
          </div>
        ) : step.status === 'completed' ? (
          <div className="wb-director-dock-row">
            <span className="wb-director-dock-note">
              {step.skippedReason
                ? `已跳过：${step.skippedReason}`
                : allCompleted && state.canRender
                  ? '全部步骤已确认完成，可直接进入实时画面播放或导出 MP4。'
                  : '本步已确认通过。'}
            </span>
            <div className="wb-director-dock-btns">
              <button type="button" className="wb-director-btn-secondary" disabled={flow.busy || anyRunning} onClick={() => setCritiqueOpen((v) => !v)}>
                重做这一步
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
            {critiqueOpen && (
              <div className="wb-director-input-row wb-director-input-full">
                <input
                  type="text"
                  className="wb-director-input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleRun() }}
                  placeholder="说明这一步要改成什么样子…"
                />
                <button type="button" className="wb-director-btn-primary" disabled={flow.busy || anyRunning} onClick={() => void handleRun()}>
                  重新运行
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="wb-director-dock-stack">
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
                  ? '回答 AI 的问题或补充要求后继续本步…'
                  : `输入第 ${stepIndex + 1} 步要求（可留空直接按步骤要求运行）…`}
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
