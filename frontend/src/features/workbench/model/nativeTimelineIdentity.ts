import type { SequenceManifest } from './sequenceManifest'

/** A recovered native timeline is usable for live playback only while the exact rendered source remains current. */
export function nativeTimelineForWorktree(
  manifest: SequenceManifest | null,
  worktree: {projectId: string; sourceHash: string; dirty: boolean | null; operationBusy: boolean; artifactPath: string | null} | null,
  projectId: string,
  duration: number,
): SequenceManifest | null {
  if (!manifest || manifest.origin !== 'native-runtime' || manifest.detail !== 'sequences'
      || !worktree || worktree.projectId !== projectId || worktree.dirty !== false || worktree.operationBusy
      || !manifest.sourceHash || manifest.sourceHash !== worktree.sourceHash
      || !manifest.artifactPath || manifest.artifactPath !== worktree.artifactPath
      || !Number.isFinite(duration) || Math.abs(manifest.durationSeconds - duration) > 0.1) return null
  return manifest
}
