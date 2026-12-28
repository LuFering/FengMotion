import { AnnotationDetails } from './AnnotationDetails'
import { TargetSummaryPill } from '@/features/chat/components/TargetSummaryPill'
import { versionSeriesOf, type ProjectVersionInfo } from '@/features/workbench/model/versionIdentity'
import type { AgentReference } from '@/api/studioApi'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import type { TimeSpan } from '@/features/workbench/model/timeRange'
import type { SessionDraft } from '@/features/chat/model/draft/draftTypes'

export interface ComposeContextBarProps {
  onClearRange: (() => void) | undefined
  /** 已不读取：「引用资源 / 清空」移到输入框内的「+」（R5 F4-1）；保留字段免改调用方 */
  onClearReferences?: () => void
  onLocateReference: (ref: AgentReference) => void
  /** 已不读取：同上 */
  onOpenResourcePicker?: () => void
  onRemoveReference: (id: string) => void
  onResetScope: (() => void) | undefined
  onRestoreVersion: ((version: number) => void) | undefined
  onToggleReferenceRole: (id: string) => void
  /** 原地替换一条引用（上传文件改用途） */
  onUpdateReference?: (ref: AgentReference) => void
  onViewLead: (() => void) | undefined
  preview: StageVisual | null
  projectId: string
  projectVersion: ProjectVersionInfo | undefined
  projectVersionNumber: number | null | undefined
  /** 已不读取：胶囊范围只认目标快照（R5 F3-2）；保留字段免改调用方 */
  rangeSpan?: TimeSpan | null | undefined
  references: AgentReference[]
  /** 已不读取：同上 */
  scope?: 'project' | 'scene' | 'selection'
  /** 任务进行中：目标与引用操作不可用，附件仍可滚动阅读 */
  locked?: boolean
  sessionDraft: { draft: SessionDraft; updateDraft: (updater: Partial<SessionDraft> | ((prev: SessionDraft) => Partial<SessionDraft>)) => SessionDraft; flushText: (text: string) => void; clearDraft: () => void; key: string }
}

/** 输入框上方只展示发送目标与意图；引用管理在输入框内的工具行。 */
export function ComposeContextBar({ onLocateReference, onClearRange, onResetScope, onRestoreVersion, onViewLead, preview, projectId, projectVersion, projectVersionNumber, references, sessionDraft, locked = false }: ComposeContextBarProps) {
  return (
    <div className="wb-compose-context" data-locked={locked || undefined}>
      {/* 仅锁定目标操作，引用列表继续保留滚轮、键盘滚动和读屏访问。 */}
      <div className="wb-compose-target" inert={locked || undefined}>
      <TargetSummaryPill
        version={preview ? preview.revision : null}
        /* 版本来源必须一起传：跨序列比大小会报假「历史」 */
        versionSeries={preview ? versionSeriesOf(preview) : null}
        /* 工程版本**只在可信时**传数字；不可信时传标记，让胶囊降级措辞，
           而不是拿「已知画面最高」去断言「已推进至 vN」。 */
        stageLeadVersion={projectVersion?.authoritative ? projectVersionNumber : null}
        versionUnconfirmed={!projectVersion?.authoritative}
        /* 范围与时间段只认目标快照（与提交同源，R5 F3-2）：没有快照就是「vN 整片」，
           不再拿工作台的 scope / 选区状态兜底 —— 那两份状态会比快照活得久，胶囊就会说「当前画面」而实际按别的发。 */
        scope={sessionDraft.draft.targetSnapshot?.scope ?? 'project'}
        key={sessionDraft.key}
        targetSnapshot={sessionDraft.draft.targetSnapshot}
        renderNoteDetails={close => <AnnotationDetails key={sessionDraft.draft.text} draft={sessionDraft.draft} close={close} />}
        draftIntent={sessionDraft.draft.intentAction}
        continuationScopeMode={sessionDraft.draft.continuationScopeMode}
        hasProject={Boolean(projectId)}
        rangeSpan={sessionDraft.draft.targetSnapshot?.rangeSpan ?? null}
        references={references}
        showReferenceCount={false}
        onClearRange={onClearRange}
        onResetScope={onResetScope}
        onRestoreVersion={onRestoreVersion}
        onViewLead={onViewLead}
        onLocateFrame={references.some((ref) => ref.role === 'target' && ref.kind === 'preview') ? (id) => {
          const target = references.find((ref) => ref.id === id && ref.kind === 'preview')
          if (target) onLocateReference(target)
        } : undefined}
        onRemoveTarget={() => {
          sessionDraft.updateDraft({ targetSnapshot: null })
          onClearRange?.()
          onResetScope?.()
        }}
      />
      </div>
    </div>
  )
}
