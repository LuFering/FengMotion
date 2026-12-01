import { useState } from 'react'
import type { StageState } from '@/features/workbench/model/stageVisual'

export interface ProgressFrameGalleryItem {
  key: string
  url: string
  caption: string
  shortLabel: string
}

/**
 * 监看画面区的空状态。
 *
 * <p>保留原来的画幅边界与外层结构（没有画面时仍是一块有边界的空场），
 * 只把「红框圈出的那几块」内容去掉：</p>
 * <ul>
 *   <li>左上角「尚未开始制作」状态角标</li>
 *   <li>标题下方那句引导说明</li>
 *   <li>「打开场景编辑器 / 制作记录 / 开始制作」按钮排</li>
 *   <li>底部整块「创作简报」（含「查看要求」与「Agent 已连接」行）</li>
 * </ul>
 *
 * <p>为什么不删这些：写要求与发起制作在左侧对话栏已有完整路径，
 * 这里再给一份入口，用户反而不知道该点哪个；一份空简报也只重复了
 * 「还没有制作要求」这句已经说过的话。</p>
 *
 * <p>标题与图标保留 —— 它回答的是「这块区域是什么、现在处于什么状态」，
 * 不是又一个动作入口。</p>
 */
export function MonitorStageEmpty({ stage, realRunning, progressFrame, progressFrames }: {
  stage: StageState
  /** 真实任务在跑（与工作流演示状态分开）：驱动画面与标题 */
  realRunning?: boolean
  /** 制作中 Agent 最近一次自检/过程帧（N-FE-B）：有就铺进画面区，制作时也能看到画面 */
  progressFrame?: { url: string; caption: string } | null
  /** 制作中本轮产出的过程画廊（最新在前）：超过 1 张时底部提供胶片缩略切换 */
  progressFrames?: ProgressFrameGalleryItem[]
  /* 以下参数保留在签名里，调用方继续按原形状传参（内容已不再渲染） */
  brief?: string
  correctionCount?: number
  onDiscuss?: () => void
  onOpenExecution?: () => void
  onEdit?: () => void
  onRealRender?: () => void
  realRenderBusy?: boolean
  renderTargetLabel?: string
}) {
  const running = Boolean(realRunning) || stage.lastRunStatus === 'running'
  /* 真实任务在跑时用「正在制作」，演示执行时说明是演示 —— 两句话不能混成一句。 */
  const runningTitle = realRunning ? '正在制作第一份画面' : '正在制作第一份画面（演示）'
  const waiting = !running && stage.lastRunStatus === 'awaiting_info'
  const title = running ? runningTitle
    : waiting ? '等待你补充制作要求'
      : stage.lastRunStatus === 'failed' ? '制作遇到了问题'
        : stage.lastRunStatus === 'cancelled' ? '已暂停这次制作'
          : '等待第一份画面'
  if (running && progressFrame) return <ProgressFrameStage frame={progressFrame} frames={progressFrames ?? []} />
  return (
    <div className="wb-preflight wb-studio-preflight" aria-live="polite">
      <div className="wb-waiting-stage">
        <div className="wb-waiting-content flex flex-col items-center justify-center">
          <h2 className="text-base font-medium text-[var(--tx2)]">{title}</h2>
          <p className="text-xs text-[var(--tx3)] mt-2 leading-relaxed">
            {waiting
              ? '在左侧控制台补充要求或提问，AI 将据此继续完善画面。'
              : running
              ? '画面生成后在这里播放，制作中产出的样图与自检帧也会实时显示。'
              : stage.lastRunStatus === 'failed'
              ? '可在左侧查看失败原因，调整要求后重试。'
              : stage.lastRunStatus === 'cancelled'
              ? '可在左侧查看制作记录，再决定如何继续。'
              : '在左侧提出制作要求。'}
          </p>
        </div>
      </div>
    </div>
  )
}

/**
 * 制作中的实时画面区：默认跟随最新一帧（角色设定表 / 场景样图 / 自检帧），
 * 本轮产出多张时底部显示轻量胶片条，可随时点选查看任意已生成样图而不打断制作。
 */
function ProgressFrameStage({ frame, frames }: {
  frame: { url: string; caption: string }
  frames: ProgressFrameGalleryItem[]
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const picked = selectedKey ? frames.find((item) => item.key === selectedKey) ?? null : null
  const active = picked ? { url: picked.url, caption: picked.caption } : frame
  const hasStrip = frames.length > 1
  return (
    <div className="wb-preflight wb-studio-preflight" aria-live="polite">
      <div className={`wb-waiting-stage wb-progress-stage${hasStrip ? ' has-strip' : ''}`}>
        <div className="wb-progress-viewport">
          <img className="wb-progress-frame" src={active.url} alt={`制作中的画面：${active.caption}`} draggable={false} />
          <span className="wb-progress-caption">
            {picked ? `过程样图 · ${active.caption}` : `正在制作 · ${active.caption}`}
          </span>
        </div>
        {hasStrip ? (
          <div className="wb-progress-strip" role="listbox" aria-label="本轮已生成过程画面">
            {frames.map((item, idx) => {
              const isSelected = picked ? item.key === picked.key : idx === 0
              return (
                <button
                  key={item.key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className="wb-progress-thumb"
                  onClick={() => setSelectedKey(idx === 0 ? null : item.key)}
                  title={item.caption}
                >
                  <span className="wb-progress-thumb-img">
                    <img src={item.url} alt="" draggable={false} />
                  </span>
                  <span className="wb-progress-thumb-name">{idx === 0 ? `最新 · ${item.shortLabel}` : item.shortLabel}</span>
                </button>
              )
            })}
          </div>
        ) : null}
      </div>
    </div>
  )
}
