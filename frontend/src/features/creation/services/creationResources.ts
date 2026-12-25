import type { AgentReference, ModificationConstraints } from '@/api/studioApi'
import type { DeliverableAsset } from '@/features/assets/hooks/usePendingAssets'

export type LibraryReference = Extract<AgentReference, { kind: 'asset' | 'reference' | 'technique' }>

export function deliveredReferences(items: DeliverableAsset[]): LibraryReference[] {
  return items.map((item): LibraryReference => {
    if (item.source === 'ref') return {
      id: `reference:${item.assetId}`, kind: 'reference', role: 'context', label: item.name,
      segmentId: item.assetId, videoId: item.refVideoId,
      startMs: item.refStart === undefined ? undefined : Math.round(item.refStart * 1000),
      endMs: item.refEnd === undefined ? undefined : Math.round(item.refEnd * 1000),
      wants: [item.refWants, item.note].filter(Boolean).join('\n') || undefined,
    }
    if (item.source === 'fx') return {
      id: `technique:${item.fxId ?? item.assetId}`, kind: 'technique', role: 'context', label: item.name,
      techniqueId: item.fxId ?? item.assetId, version: item.fxVersion, techniqueVersion: item.fxVersion,
      intent: item.purpose === 'reference' ? 'reference' : 'apply',
    }
    return {
      id: `asset:${item.assetId}`, kind: 'asset', role: 'context', label: item.name,
      assetId: item.assetId, purpose: item.purpose, note: item.note,
    }
  })
}

export type UploadReference = Extract<AgentReference, { kind: 'upload' }>

/** 三库引用与用户上传文件引用都要随创作请求送达；其余（project/frame 等定位）由各自链路处理。 */
export const libraryReferences = (refs: AgentReference[]) =>
  refs.filter((ref): ref is LibraryReference | UploadReference => ref.kind === 'asset' || ref.kind === 'reference' || ref.kind === 'technique' || ref.kind === 'upload')

/** 与界面所示范围同源；未指定局部定位或保留条件时原样发送用户原话，不拼接系统样板约束。 */
export function creationIntent(prompt: string, refs: AgentReference[], constraints: ModificationConstraints, keepNotes: string): string {
  const locations = refs.filter((ref) =>
    !['asset', 'reference', 'technique', 'upload'].includes(ref.kind)
    && !(ref.kind === 'project' && ref.role === 'target')
  )
  const rules = [
    constraints.preserveCamera && '保留已有运镜',
    constraints.preserveCaptions && '保留已有字幕',
    constraints.reuseExistingComponents && '优先复用已有组件',
    constraints.limitToSelection && '将改动限制在指定目标',
    constraints.preserveOutsideSelection && '选区以外的画面保持不变',
    constraints.durationSeconds && `目标时长 ${constraints.durationSeconds} 秒`,
    constraints.resolution && `目标分辨率 ${constraints.resolution}`,
    keepNotes.trim(),
  ].filter(Boolean)
  if (!locations.length && !rules.length) return prompt
  return [prompt, locations.length ? `用户指定的目标与上下文（时间单位为秒；bbox 为画面归一化坐标）：\n${JSON.stringify(locations, null, 2)}` : '',
    rules.length ? `保留与修改要求：\n${rules.map((rule) => `- ${rule}`).join('\n')}` : '',
    '若无法定位目标、缺少实际画面或不能满足保留条件，请说明并询问，不要悄悄扩大修改范围。',
  ].filter(Boolean).join('\n\n')
}
