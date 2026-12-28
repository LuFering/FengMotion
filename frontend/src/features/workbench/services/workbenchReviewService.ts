import { persistLocalDocument } from '@/shared/local-documents/localDocuments'

/** 创作要求快照：原始需求、修正记录与保留说明；随修改请求一并提交。 */
export interface BriefCorrection { id: string; text: string; createdAt: string }
export interface CreativeBriefSnapshot { original: string; corrections: BriefCorrection[]; keepNotes: string }
export type WorkbenchReviewState = CreativeBriefSnapshot
const key = (projectId: string) => `fengmotion:review:v1:${projectId}`
const empty = (): WorkbenchReviewState => ({ original: '', corrections: [], keepNotes: '' })

/**
 * 读取本机的创作要求。旧版本曾在这里存过一份「看片意见」（opinions），
 * 界面早已不再显示，读入时直接丢弃，不再校验、不再写回。
 */
export function readWorkbenchReview(projectId: string): WorkbenchReviewState {
  try {
    const value = JSON.parse(localStorage.getItem(key(projectId)) ?? 'null') as Partial<CreativeBriefSnapshot> | null
    if (!value || typeof value.original !== 'string' || !Array.isArray(value.corrections)) return empty()
    return {
      original: value.original,
      keepNotes: typeof value.keepNotes === 'string' ? value.keepNotes : '',
      corrections: value.corrections.filter((c) => typeof c?.id === 'string' && typeof c.text === 'string' && typeof c.createdAt === 'string'),
    }
  } catch { return empty() }
}
export function saveWorkbenchReview(projectId: string, state: WorkbenchReviewState): boolean {
  try { localStorage.setItem(key(projectId), JSON.stringify(state)); persistLocalDocument(key(projectId), state); return true } catch { return false }
}
export function newReviewId() { return crypto.randomUUID() }
