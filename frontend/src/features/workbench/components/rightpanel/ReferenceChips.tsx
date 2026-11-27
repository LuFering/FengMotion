import type { AgentReference } from '@/api/studioApi'
import { UploadPurposeSelect } from '@/features/chat/components/UploadPurposeSelect'
import { uploadRefLabel } from '@/features/workbench/hooks/rightpanel/useWorkbenchUploads'

/* ── 输入框上方的引用条：只列参考素材与上下文引用 ───────────────────
   R5 F3-2：修改目标只有一处 —— 目标胶囊（与提交同源）。这里**永远不再列出 role=target 的引用**，
   否则会出现「目标胶囊 + 『目标 整片工程修改 ×』芯片」两个目标并存（排版审查 P0）。
   R5 F4-1：「引用资源」「清空」已并进输入框内左下的「+」（LeiBoxComposer addMenu），
   这里不再画自己的「+」；没有可列的引用时整条不渲染，不空占一行。 */
export function ReferenceChips({ references, onRemoveReference, onLocateReference,
  onToggleReferenceRole, onUpdateReference, locked = false }:
  { references: AgentReference[]
    onRemoveReference: (id: string) => void; onLocateReference: (ref: AgentReference) => void
    onToggleReferenceRole: (id: string) => void
    /** 原地替换一条引用（上传文件改用途）；不传则不显示用途切换 */
    onUpdateReference?: (ref: AgentReference) => void
    /** 任务进行中只读，保留列表滚动 */
    locked?: boolean }) {
  /* 三库引用单独标出来：它们决定 agent 会去读哪个文件、哪一段，
     和画面位置引用不是一回事。 */
  const libraryKinds = new Set(['asset', 'reference', 'technique', 'upload'])
  const shown = references.filter((ref) => ref.role !== 'target')
  if (shown.length === 0) return null
  return (
    <div className="fw-ref-chips" role="region" aria-label="引用素材" tabIndex={0}>
      {shown.map((ref) => (
        <span key={ref.id} className="fw-ref-chip" data-role={ref.role}>
          <button className="fw-ref-role" type="button" title={ref.kind === 'preview' && !ref.source.workflowId && ref.source.origin !== 'editor' ? '参考资料仅作为上下文' : '切换目标/上下文'} disabled={locked || (ref.kind === 'preview' && (ref.endTimeSeconds !== undefined || (!ref.source.workflowId && ref.source.origin !== 'editor')))}
                  onClick={() => onToggleReferenceRole(ref.id)}>上下文</button>
          <button className="fw-ref-label" type="button" title={ref.label} aria-label={`定位到引用：${ref.label}`} disabled={locked}
                  onClick={() => {
                    /* 三库资源没有「画面位置」可定位：不假装跳转成功。 */
                    if (libraryKinds.has(ref.kind)) return
                    onLocateReference(ref)
                  }}>{ref.label}</button>
          {ref.kind === 'upload' && onUpdateReference && (
            <UploadPurposeSelect name={ref.name ?? ref.label} mimeType={ref.mimeType ?? (ref.purpose === 'audio' ? 'audio/mpeg' : undefined)}
                                 purpose={ref.purpose} disabled={locked}
                                 onChange={(p) => onUpdateReference({ ...ref, purpose: p, label: uploadRefLabel(ref.name ?? ref.fileId, p) })} />
          )}
          <button type="button" title="移除引用" disabled={locked} onClick={() => onRemoveReference(ref.id)}>×</button>
        </span>
      ))}
    </div>
  )
}
