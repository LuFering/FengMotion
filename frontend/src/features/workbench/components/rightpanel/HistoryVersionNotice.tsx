import { UiIcon } from '@/shared/icons/UiIcon'
import { Clock } from '@untitledui/icons'
import type { StageVisual } from '@/features/workbench/model/stageVisual'

export interface HistoryVersionNoticeProps {
  onRestoreVersion: ((version: number) => void) | undefined
  onViewLead: (() => void) | undefined
  preview: StageVisual
  projectVersionAuthoritative: boolean | undefined
  projectVersionNumber: number
}

/** 正在查看历史版本画面时的提醒条：说明修改会基于哪个版本，并提供「恢复至此版」与「回到最新版」。 */
export function HistoryVersionNotice({ onRestoreVersion, onViewLead, preview, projectVersionAuthoritative, projectVersionNumber }: HistoryVersionNoticeProps) {
  return (
    <div className="mb-1.5 px-2.5 py-1 rounded-lg bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] border border-[color-mix(in_srgb,var(--warn)_28%,transparent)] text-xs flex items-center justify-between text-[var(--warn)]">
      <span className="flex items-center gap-1.5 text-[11px] truncate">
        <UiIcon icon={Clock} size="xs" className="text-[var(--warn)] shrink-0" />
        <span className="truncate">
          {projectVersionAuthoritative
            ? `正在查看历史 v${preview.revision}（修改将基于最新工程 v${projectVersionNumber}）`
            : `正在查看 v${preview.revision}，已知有更新的画面 v${projectVersionNumber}（工程版本未能确认）`}
        </span>
      </span>
      <div className="flex items-center gap-2 shrink-0 text-[11px]">
        <button
          type="button"
          className="text-[var(--warn)] hover:text-[var(--tx)] underline cursor-pointer"
          onClick={() => onRestoreVersion?.(preview.revision)}
          title="将工程代码恢复到此版本并作为修改基准"
        >
          恢复至此版
        </button>
        <button
          type="button"
          className="text-[var(--tx2)] hover:text-[var(--tx)] cursor-pointer"
          onClick={() => onViewLead?.()}
          title="切回最新版本画面"
        >
          回到最新版
        </button>
      </div>
    </div>
  )
}
