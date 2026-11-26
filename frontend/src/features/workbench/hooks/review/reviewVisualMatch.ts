import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { versionSeriesKey } from '@/features/workbench/model/versionIdentity'

/**
 * 审阅意见 → 当时那条画面的匹配（纯函数，审阅台与定位共用）。
 *
 * <p>为什么不能只按「版本号 + origin」找：</p>
 * <ul>
 *   <li>试片与工作流产物的编号按场景文档 / 工作流各自从 1 开始，同 origin 的「v2」可能毫无关系；</li>
 *   <li>场景画面的 id 是 `scene:<版本号>`，同号重算后新产物拿到的 id 与旧产物完全一样 ——
 *       只按 id 匹配也会把旧意见落到新产物上。</li>
 * </ul>
 * <p>所以匹配必须同时核对具体序列、唯一性、文件指纹与生成时间；任何一项对不上都拒绝绑定，
 * 并给出用户能看懂的原因，不猜。</p>
 */

export type ReviewMatchFailure = 'no-identity' | 'missing' | 'ambiguous' | 'recomputed'

export type ReviewVisualMatch =
  | { visual: StageVisual; failure: null; message: '' }
  | { visual: null; failure: ReviewMatchFailure; message: string }

export interface ReviewVisualIdentity {
  /** 记录时的画面 id */
  visualId?: string
  /** 记录时的版本号 */
  revision?: number
  origin?: 'scene' | 'workflow' | 'editor'
  /** 记录时引用的画面文件地址（指纹），没有就不核对 */
  file?: string
  /** 意见记录时间：画面若明显晚于它产生，就不可能是当时看的那条 */
  recordedAt?: string
  /** 序列身份补充：试片的 sceneId / 产物的 workflowId */
  artifactId?: string
  workflowId?: string
}

/** 时钟误差容忍：前后端时间不完全一致，留两分钟余量。 */
const CLOCK_SLACK_MS = 2 * 60 * 1000

/** 文件指纹：后端产物地址的路径参数优先（基址变化不影响），否则取路径部分。 */
export function fileFingerprint(file: string | undefined | null): string | null {
  if (!file) return null
  /* 两侧必须同一套规范化：引用里存的是完整地址（?path=renders/x.mp4），
     画面侧可能直接是相对路径（renders/x.mp4），都归一成去掉开头 ./ 与 / 的相对路径。 */
  const strip = (value: string) => value.replace(/^(\.\/|\/)+/, '')
  try {
    const url = new URL(file, 'http://local.invalid')
    const path = url.searchParams.get('path')
    return strip(path ?? decodeURIComponent(url.pathname))
  } catch {
    return strip(file)
  }
}

const seriesLabel = (origin: 'scene' | 'workflow' | 'editor') =>
  origin === 'scene' ? '场景版本' : origin === 'editor' ? '编辑器试片' : '工作流产物'

function expectedSeriesKey(identity: ReviewVisualIdentity): string | null {
  const origin = identity.origin ?? 'scene'
  if (origin === 'scene') return 'scene'
  if (origin === 'editor') return identity.artifactId?.trim() ? `editor:${identity.artifactId.trim()}` : null
  return identity.workflowId?.trim() ? `workflow:${identity.workflowId.trim()}` : null
}

function fail(failure: ReviewMatchFailure, message: string): ReviewVisualMatch {
  return { visual: null, failure, message }
}

/** 找到的画面是否就是记录时那一条：文件与生成时间都要对得上。 */
function verify(visual: StageVisual, identity: ReviewVisualIdentity, label: string): ReviewVisualMatch {
  const recorded = fileFingerprint(identity.file)
  const current = fileFingerprint(visual.artifactPath ?? visual.file)
  if (recorded && current && recorded !== current) {
    return fail('recomputed', `${label} 已被重新生成（文件已从 ${recorded.split('/').pop()} 换成 ${current.split('/').pop()}），不是这条意见当时看的画面。`)
  }
  const recordedAt = identity.recordedAt ? Date.parse(identity.recordedAt) : NaN
  const createdAt = Date.parse(visual.createdAt)
  if (Number.isFinite(recordedAt) && Number.isFinite(createdAt) && createdAt - recordedAt > CLOCK_SLACK_MS) {
    return fail('recomputed', `${label} 是这条意见之后重新生成的同号产物，不是当时看的画面。`)
  }
  return { visual, failure: null, message: '' }
}

export function matchReviewVisual(visuals: StageVisual[], identity: ReviewVisualIdentity): ReviewVisualMatch {
  const origin = identity.origin ?? 'scene'
  const label = typeof identity.revision === 'number' ? `${seriesLabel(origin)} v${identity.revision}` : '该画面'

  if (identity.visualId) {
    const byId = visuals.find((v) => v.id === identity.visualId)
    if (!byId) return fail('missing', `${label} 的画面文件已不可用（可能已被清理），无法还原当时的画面。`)
    return verify(byId, identity, label)
  }

  if (typeof identity.revision !== 'number') {
    return fail('no-identity', '这条意见没有记录版本或画面，无法确认它针对哪一版。')
  }

  const key = expectedSeriesKey(identity)
  if (!key) {
    return fail('no-identity', `这条意见只记了「${label}」，没有记下是哪一份场景文档或工作流，不同来源的同号版本无法区分。`)
  }
  const candidates = visuals.filter((v) => v.revision === identity.revision && versionSeriesKey(v) === key)
  if (!candidates.length) return fail('missing', `${label} 的画面文件已不可用（可能已被清理），无法还原当时的画面。`)
  if (candidates.length > 1) return fail('ambiguous', `${label} 有 ${candidates.length} 份同号产物，无法确认这条意见针对哪一份。`)
  return verify(candidates[0], identity, label)
}

/** 意见里与匹配相关的最小字段（不依赖服务层类型，便于纯 Node 测试）。 */
export interface OpinionIdentitySource {
  createdAt: string
  baseVersion?: number
  baseVisualId?: string
  baseOrigin?: 'scene' | 'workflow' | 'editor'
  resultVersion?: number
  resultVisualId?: string
  resultOrigin?: 'scene' | 'workflow' | 'editor'
  request: { references?: { role?: string; kind?: string; source?: { visualId?: string; revision?: number; origin?: 'scene' | 'workflow' | 'editor'; file?: string; artifactId?: string; workflowId?: string } }[] }
}

/**
 * 取意见某一侧的身份。
 *
 * <p>记录时机：工作台在结果返回之后才写入意见，所以意见时间不早于两侧画面的生成时间 ——
 * 画面若明显晚于意见，只可能是之后的同号重算。</p>
 */
export function opinionIdentity(opinion: OpinionIdentitySource, side: 'base' | 'result'): ReviewVisualIdentity | null {
  if (side === 'result') {
    if (!opinion.resultVisualId && typeof opinion.resultVersion !== 'number') return null
    return { visualId: opinion.resultVisualId, revision: opinion.resultVersion, origin: opinion.resultOrigin ?? 'scene', recordedAt: opinion.createdAt }
  }
  const source = opinion.request.references?.find((r) => r.role === 'target' && r.kind === 'preview')?.source
  const visualId = opinion.baseVisualId || source?.visualId
  const revision = opinion.baseVersion ?? source?.revision
  if (!visualId && typeof revision !== 'number') return null
  return {
    visualId,
    revision,
    origin: opinion.baseOrigin ?? source?.origin ?? 'scene',
    file: source?.file,
    artifactId: source?.artifactId,
    workflowId: source?.workflowId,
    recordedAt: opinion.createdAt,
  }
}
