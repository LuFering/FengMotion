export const CLIP_NAME_MAX_LEN: 80
export function cleanTrackText(value: string | undefined, limit: number, fallback: string): string
type SceneClip = { group: string; name: string; ancestors: string[]; start: number; duration: number }
export function qualifiedName(clip: SceneClip, clips: SceneClip[]): string
