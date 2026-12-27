import type { SourceTargetContext } from '@/api/sourceRender'
import type { TargetSnapshot } from '@/features/chat/model/draft/draftTypes'
import type { NormRect } from './elementEdit'

export type AnnotationSource = NonNullable<NonNullable<TargetSnapshot['annotation']>['source']>
export interface AnnotationTarget {
  label: string
  rect: NormRect
  source?: AnnotationSource
}
export interface AnnotationActions {
  key: string
  hasTarget: boolean
  canAppend?: boolean
  canAppendSource?: boolean
  add: (target: AnnotationTarget, text: string, current: () => boolean, append?: boolean, sendNow?: boolean) => Promise<boolean>
}

/** 工作稿在撰写批注期间可能发生变化，连同文件和项目身份一起复核。 */
export function matchesAnnotationSource(saved: AnnotationSource, result: SourceTargetContext) {
  return Boolean(saved.sourceHash && saved.fileHash && result?.target &&
    saved.projectId === result.projectId && saved.sourceHash === result.sourceHash &&
    saved.baseVersion === result.baseVersion && saved.fileHash === result.target.fileHash)
}
