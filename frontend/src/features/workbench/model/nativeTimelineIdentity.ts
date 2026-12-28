import type { SequenceManifest } from './sequenceManifest'

interface WorktreeIdentity {
  projectId: string
  sourceHash: string
  dirty: boolean | null
  operationBusy: boolean
  artifactPath: string | null
}

function matchesWorktree(worktree: WorktreeIdentity | null, projectId: string, artifactPath?: string | null, sourceHash?: string) {
  return Boolean(worktree && worktree.projectId === projectId && worktree.dirty === false && !worktree.operationBusy
    && sourceHash && sourceHash === worktree.sourceHash && artifactPath && artifactPath === worktree.artifactPath)
}

/** 实时工作稿没有自己的 MP4。只有逐帧对应的上次成片才可用于胶片条和悬停预览。 */
export function canUseLiveFilmstrip(
  worktree: WorktreeIdentity | null,
  projectId: string,
  artifactPath: string | null,
  film: {sourceHash?: string; fps?: number; totalFrames: number | null} | null,
  live: {fps: number; durationInFrames: number},
): boolean {
  return Boolean(film && film.fps === live.fps && film.totalFrames === live.durationInFrames
    && matchesWorktree(worktree, projectId, artifactPath, film.sourceHash))
}

/** A recovered native timeline is usable for live playback only while the exact rendered source remains current. */
export function nativeTimelineForWorktree(
  manifest: SequenceManifest | null,
  worktree: WorktreeIdentity | null,
  projectId: string,
  duration: number,
): SequenceManifest | null {
  if (!manifest || manifest.origin !== 'native-runtime' || manifest.detail !== 'sequences'
      || !matchesWorktree(worktree, projectId, manifest.artifactPath, manifest.sourceHash)
      || !Number.isFinite(duration) || Math.abs(manifest.durationSeconds - duration) > 0.1) return null
  return manifest
}
