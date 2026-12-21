import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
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
    <div className="wb-history-notice">
      <div className="wb-history-context">
        <UiIcon icon={SemIcons.clock} size="sm" />
        <span>{projectVersionAuthoritative
          ? `正在查看历史 v${preview.revision}，修改将基于最新工程 v${projectVersionNumber}。`
          : `正在查看 v${preview.revision}，已有更新画面 v${projectVersionNumber}。工程版本尚未确认。`}</span>
      </div>
      <div className="wb-history-actions">
        {onRestoreVersion && (
          <Button type="button" size="xs" variant="ghost" onClick={() => onRestoreVersion(preview.revision)}
            title="将工程代码恢复到此版本并作为修改基准">
            恢复至此版
          </Button>
        )}
        {onViewLead && (
          <Button type="button" size="xs" variant="ghost" onClick={onViewLead}>
            {projectVersionAuthoritative ? '回到最新版' : '查看较新画面'}
          </Button>
        )}
      </div>
    </div>
  )
}
