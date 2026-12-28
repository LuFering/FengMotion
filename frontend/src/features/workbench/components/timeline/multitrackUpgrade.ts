/**
 * 时间线整片态识别与「拆为多轨」主动升级判定。
 *
 * <p>纯函数模块：区分「已确认只有整片（detail=composition）」与「其他未核对状态」，
 * 并统一保护历史版本、只读模式、忙碌态与局部目标冲突，只做对话预填、绝不自动提交。</p>
 */
import type { SequenceEntry, SequenceManifest, SequenceTrack } from '@/features/workbench/model/sequenceManifest'
import type { VersionStanding } from '@/features/workbench/model/versionIdentity'

export const MULTITRACK_SPLIT_PROMPT =
  '请把当前工程中可独立修改的背景、主体、文字等拆为具名多轨，保持画面、样式、叠放顺序、动画时序和音频不变。只改工作稿，不出片。'

export interface TimelineMediaIdentity {
  artifactPath?: string | null
  sourceHash?: string | null
  duration: number
}

/**
 * 判断清单是否「已确认属于当前视频，且确实只有整片、没有独立轨道」。
 *
 * <p>身份核对口径与 {@code manifestMatches} 一致：artifactPath / sourceHash / duration
 * 任一项对不上都返回 false，让调用方保留真实的「轨道未核对」提示。</p>
 */
export function isConfirmedCompositionOnlyManifest(
  manifest: SequenceManifest | null | undefined,
  media: TimelineMediaIdentity,
): boolean {
  if (!manifest || manifest.detail !== 'composition') return false
  if (!Number.isFinite(media.duration) || media.duration <= 0) return false
  if (Math.abs(manifest.durationSeconds - media.duration) > 0.1) return false
  if (manifest.tracks.length !== 1 || manifest.tracks[0].clips.length > 1) return false
  if (manifest.artifactPath || media.artifactPath) {
    return Boolean(manifest.artifactPath)
      && manifest.artifactPath === media.artifactPath
      && (!media.sourceHash || manifest.sourceHash === media.sourceHash)
  }
  return Boolean(manifest.sourceHash)
    && Boolean(media.sourceHash)
    && manifest.sourceHash === media.sourceHash
}

export interface TimelineTrackDisplayResult {
  tracks: SequenceTrack[]
  verified: boolean
  /** 已确认当前成片没有独立轨道（隐藏重复的 Main 占位轨与误导的「轨道未核对」）。 */
  compositionOnly: boolean
}

/**
 * 统一决定时间线展示哪些轨道、是否已核对、以及是否处于「已确认无独立轨道」状态。
 *
 * <ul>
 *   <li>实时模式且已有轨道：直接展示实时轨道（verified=true）；采集完成且无任何轨道时标为 compositionOnly。</li>
 *   <li>成片模式且 detail=composition 身份已核对：不把合成的 Main 占位轨画成重复行，标为 compositionOnly。</li>
 *   <li>其余情形（detail=limited/unavailable、sourceHash 不匹配/缺失、清单缺失等）：保留原参考轨与真实未核对提示。</li>
 * </ul>
 */
export function resolveTimelineTrackDisplay(params: {
  liveActive: boolean
  liveTracks: SequenceTrack[]
  liveLayersPending: boolean
  manifestStatus: 'loading' | 'missing' | 'invalid' | 'ready' | 'error'
  sequenceManifest: SequenceManifest | null
  timelineManifest: SequenceManifest | null
  referenceTimeline: SequenceManifest | null
  fallbackTracks: SequenceTrack[]
  media: TimelineMediaIdentity
}): TimelineTrackDisplayResult {
  const {
    liveActive,
    liveTracks,
    liveLayersPending,
    manifestStatus,
    sequenceManifest,
    timelineManifest,
    referenceTimeline,
    fallbackTracks,
    media,
  } = params

  if (liveActive) {
    const compositionOnly = !liveLayersPending && liveTracks.length === 0
    return {
      tracks: liveTracks,
      verified: true,
      compositionOnly,
    }
  }

  if (manifestStatus === 'ready' && isConfirmedCompositionOnlyManifest(sequenceManifest, media)) {
    return {
      tracks: [],
      verified: false,
      compositionOnly: true,
    }
  }

  if (timelineManifest) {
    return {
      tracks: timelineManifest.tracks,
      verified: true,
      compositionOnly: false,
    }
  }

  if (referenceTimeline) {
    return {
      tracks: referenceTimeline.tracks,
      verified: false,
      compositionOnly: false,
    }
  }

  return {
    tracks: fallbackTracks,
    verified: false,
    compositionOnly: false,
  }
}

export type MultitrackSplitState =
  | { visible: false; allowed: false; reason?: string }
  | { visible: true; allowed: false; reason: string }
  | { visible: true; allowed: true }

/**
 * 判定「拆为多轨」入口是否展示以及当前是否可触发。
 *
 * <p>仅当前可改工程展示入口；历史版本、非场景产物、未确认版本基准与无源码工程一律隐藏入口并禁止触发；
 * 忙碌态、「只讨论」只读模式与已选定局部修改目标时保留入口但禁用，避免清空目标或产生冲突。</p>
 */
export function evaluateMultitrackSplitAction(params: {
  compositionOnly: boolean
  hasProject: boolean
  filmProjectReady: boolean
  liveActive: boolean
  viewedPreviewOrigin: 'scene' | 'editor' | 'workflow' | null
  viewedStanding: VersionStanding
  projectVersionAuthoritative: boolean
  isHistoricalVersion: boolean
  previewReady: boolean
  previewFailed: boolean
  busy: boolean
  readOnlyMode: boolean
  hasConflictingTarget: boolean
  backendDisconnected: boolean
}): MultitrackSplitState {
  if (!params.compositionOnly || !params.hasProject) {
    return { visible: false, allowed: false }
  }
  if (!params.filmProjectReady) {
    return { visible: false, allowed: false, reason: '当前项目没有可修改的工程源码，无法拆为多轨' }
  }
  if (params.isHistoricalVersion) {
    return { visible: false, allowed: false, reason: '当前查看的是历史版本或未确认版本，切回当前工程版本后可拆为多轨' }
  }
  if (!params.liveActive) {
    if (params.viewedPreviewOrigin !== 'scene' || params.viewedStanding !== 'current' || !params.projectVersionAuthoritative) {
      return { visible: false, allowed: false, reason: '仅当前可改工程版本支持拆为多轨' }
    }
  } else if (params.viewedPreviewOrigin !== null) {
    if (params.viewedPreviewOrigin !== 'scene' || params.viewedStanding !== 'current' || !params.projectVersionAuthoritative) {
      return { visible: false, allowed: false, reason: '仅当前可改工程版本支持拆为多轨' }
    }
  }

  if (params.busy) {
    return { visible: true, allowed: false, reason: '正在执行制作或出片，完成后可拆为多轨' }
  }
  if (!params.liveActive && (params.previewFailed || !params.previewReady)) {
    return { visible: true, allowed: false, reason: '预览画面尚未就绪，稍后可拆为多轨' }
  }
  if (params.backendDisconnected) {
    return { visible: true, allowed: false, reason: '未连接到后端服务，恢复连接后可拆为多轨' }
  }
  if (params.readOnlyMode) {
    return { visible: true, allowed: false, reason: '当前处于「只讨论」只读模式，切换到制作后可拆为多轨' }
  }
  if (params.hasConflictingTarget) {
    return { visible: true, allowed: false, reason: '当前已选定局部修改目标，请先清除选区或目标后再拆为多轨' }
  }

  return { visible: true, allowed: true }
}

export type MultitrackPrefillPlan =
  | { ok: false; reason: string }
  | { ok: true; mode: 'filled' | 'appended' | 'already_present'; nextText: string; notice: string }

/**
 * 计算点击「拆为多轨」后的对话预填方案：
 * - 不自动提交；
 * - 输入框为空时直接填入；
 * - 输入框已有其他内容时保留原内容并在新行追加，绝不清空用户输入；
 * - 输入框已包含同一要求时不重复追加。
 */
export function planMultitrackPrefill(params: {
  state: MultitrackSplitState
  currentDraftText: string
  prompt?: string
}): MultitrackPrefillPlan {
  const prompt = params.prompt ?? MULTITRACK_SPLIT_PROMPT
  if (!params.state.allowed) {
    return { ok: false, reason: params.state.reason || '当前状态暂不支持拆为多轨' }
  }
  const current = params.currentDraftText
  if (!current.trim()) {
    return {
      ok: true,
      mode: 'filled',
      nextText: prompt,
      notice: '已在对话中填入拆为多轨要求，确认后发送即可。',
    }
  }
  if (current.includes(prompt)) {
    return {
      ok: true,
      mode: 'already_present',
      nextText: current,
      notice: '拆为多轨要求已在对话输入框中，可直接编辑或发送。',
    }
  }
  return {
    ok: true,
    mode: 'appended',
    nextText: `${current.trimEnd()}\n${prompt}`,
    notice: '已在现有输入后追加拆为多轨要求，原有输入已保留，确认后发送即可。',
  }
}

/**
 * 点击多轨轨头时，挑选该轨道上最应被选中的片段：
 * 优先选当前播放头正落入的片段；否则选首段，方便一键定位并引用给 AI。
 */
export function preferredClipForTrack(track: SequenceTrack, currentTime: number): SequenceEntry | null {
  if (!track.clips.length) return null
  if (Number.isFinite(currentTime)) {
    const active = track.clips.find(
      (clip) => currentTime >= clip.start - 1e-6 && currentTime < clip.start + clip.duration,
    )
    if (active) return active
  }
  return track.clips[0]
}

/** 轨道控制沿用的来源：实时工作稿或当前成片的版本与源码指纹；实时模式下另带工作稿时长（毫秒）。 */
export interface TrackActionSource {
  origin: 'live' | 'film'
  version: number
  sourceHash: string
  liveDurationMs?: number
}

/**
 * 轨道控制沿用原确认条，只生成一条交给 AI 的请求，不直接改工程。
 *
 * 单片段轨道：整轨恰好是一个可核验片段，按片段身份（trackClip）精确定位。
 * 多片段轨道：单个片段 ID 指代不了整轨，按整轨出现的时间段提交，简报里列出该轨全部片段名；
 * 实时工作稿可以比上一版成片长，带上工作稿时长，避免被成片片长拦下。
 */
export function planTrackAction(
  action: 'toggle-visibility' | 'toggle-muted',
  track: SequenceTrack,
  source: TrackActionSource,
) {
  if (track.locked || !track.clips.length || !source.sourceHash) return null
  const label = action === 'toggle-muted'
    ? (track.muted ? '取消静音' : '静音轨道')
    : (track.hidden ? '显示轨道' : '隐藏轨道')
  if (track.clips.length === 1) {
    const clip = track.clips[0]
    return {
      action, label, trackId: track.id,
      brief: `对「${track.name}」执行「${label}」，保留该轨的源码与时序，其他轨道保持不变。`,
      span: { start: clip.start, end: clip.start + clip.duration },
      selection: {
        version: source.version, sourceHash: source.sourceHash,
        clip: { origin: source.origin, trackId: track.id, trackName: track.name, clipId: clip.id, clipName: clip.name },
      },
    }
  }
  const clipNames = [...new Set(track.clips.map((clip) => clip.name).filter(Boolean))]
  const start = Math.min(...track.clips.map((clip) => clip.start))
  const end = Math.max(...track.clips.map((clip) => clip.start + clip.duration))
  /* 实时工作稿可以比上一版成片长：必须有有效工作稿时长才能按工作稿核对，缺失时不退化成成片时段以免被旧成片时长拦截。 */
  const liveDurationMs = source.origin === 'live'
    ? (Number.isSafeInteger(source.liveDurationMs) && source.liveDurationMs! > 0 ? source.liveDurationMs : null)
    : undefined
  if (source.origin === 'live' && liveDurationMs === null) return null
  return {
    action, label, trackId: track.id,
    brief: `对「${track.name}」整条轨道执行「${label}」，涉及片段：${clipNames.join('、')}。保留这些片段的源码与时序，其他轨道保持不变。`,
    span: { start, end },
    selection: typeof liveDurationMs === 'number' ? { version: source.version, sourceHash: source.sourceHash, liveDurationMs } : undefined,
  }
}
