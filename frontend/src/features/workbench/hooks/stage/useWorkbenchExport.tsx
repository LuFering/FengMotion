import { toast } from '@/shared/lib/toast'
import { useRef } from 'react'
import type * as React from 'react'
import { quickActions, type SideTab } from '@/features/workbench/model/workbenchConsole'
import type { ModificationConstraints } from '@/api/studioApi'
import { versionBadgeLabel, versionItemLabel } from '@/features/workbench/model/versionIdentity'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/shared/ui/tooltip'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import type { WorkbenchProps } from '@/features/workbench/Workbench'

/**
 * 导出文件名：「项目名-v版本号.mp4」（RC10：原先是内部 id，用户在下载文件夹里认不出是哪条片、哪一版）。
 * 去掉文件系统不允许的字符；项目名为空时退回「FengMotion」。
 */
export function exportFileName(projectName: string | null | undefined, revision: number, file?: string | null): string {
  const safe = (projectName ?? '').replace(/[\\/:*?"<>|\p{Cc}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'FengMotion'
  const ext = /\.(mp4|mov|webm)(?:[?#]|$)/i.exec(file ?? '')?.[1]?.toLowerCase() ?? 'mp4'
  return `${safe}-v${revision}.${ext}`
}

/**
 * 下载落到哪里：浏览器进默认下载文件夹；桌面壳没有接管下载时 Electron 会弹保存窗口。
 * 仅在无受管保存回执时使用。
 */
export function exportWhereNote(): string {
  const desktop = typeof window !== 'undefined' && window.fengmotion?.isDesktop === true
  return desktop && window.fengmotion?.desktopSettings ? '使用桌面导出设置指定的位置或保存窗口' : desktop ? '在弹出的保存窗口里选择位置即可' : '默认进入浏览器的下载文件夹（通常是「下载」）'
}

/**
 * 下载一条整片（工作台顶栏与「发布与验收」共用同一套行为与文案）。
 *
 * <p>桌面受管成片由主进程流式保存并回报结果。浏览器先取字节、校验类型与大小，再用 blob: 地址发起下载：产物地址与页面不同源，
 * 直接 <a download> 会被浏览器当页面打开；取字节也能据此判断成败。
 * 发起下载之后浏览器不回报是否落盘，所以成功文案只写「已发起下载」。</p>
 *
 * @returns ok 表示已发起下载；message 为给用户看的一句结果
 */
export async function downloadDeliverable(target: Pick<StageVisual, 'file' | 'name' | 'revision'> & Partial<StageVisual>, fileName?: string): Promise<{ ok: boolean; message: string; notified?: boolean }> {
  const label = target.origin ? versionItemLabel(target as StageVisual) : `v${target.revision}`
  if (!target.file) return { ok: false, message: `${label} 的整片没有可下载的地址，无法导出。` }
  try {
    const bridge = typeof window === 'undefined' ? undefined : window.fengmotion
    if (bridge?.saveFilm && target.file.includes('/artifacts/content?') && new URL(target.file).searchParams.get('path')?.startsWith('renders/')) {
      const saved = await bridge.saveFilm(target.file, fileName ?? target.name)
      if (saved.state === 'cancelled') return { ok: false, message: '已取消保存，成片仍在项目中。' }
      if (saved.state === 'failed') return { ok: false, message: '保存失败，' + (saved.reason ?? '请重试。') }
      const message = `已保存「${saved.name}」 · ${(saved.bytes / 1024 / 1024).toFixed(1)} MB`
      if (bridge.revealFilm) toast(message, { action: { label: '在文件夹中显示', run: () => {
        void bridge.revealFilm!(saved.receipt).catch(() => false).then(ok => { if (!ok) toast('文件已移动或保存记录已过期。') })
      } } })
      return { ok: true, message, notified: !!bridge.revealFilm }
    }
    const response = await fetch(target.file)
    if (!response.ok) return { ok: false, message: `导出失败：${label} 的整片无法读取（HTTP ${response.status}）。` }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    if (contentType && !contentType.startsWith('video/') && !contentType.includes('octet-stream')) {
      return { ok: false, message: `导出失败：${label} 返回的不是视频（${contentType.slice(0, 40)}）。` }
    }
    const blob = await response.blob()
    if (blob.size === 0) return { ok: false, message: `导出失败：${label} 的整片是空文件。` }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName ?? target.name
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    const size = `${(blob.size / 1024 / 1024).toFixed(1)} MB`
    /* 只说「已发起下载」：浏览器下载没有落盘回执。 */
    const what = fileName ? `「${fileName}」` : ` ${label} 的整片`
    return { ok: true, message: `已发起下载${what}（${label} · ${size}），${exportWhereNote()}` }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, message: `导出失败：无法读取 ${label} 的整片（${message.slice(0, 80)}）。` }
  }
}

export interface UseWorkbenchExportArgs {
  constraints: ModificationConstraints
  deliverableLead: StageVisual | null
  exporting: boolean
  focusFeedback: () => void
  onNavigate?: WorkbenchProps['onNavigate']
  openReview: (tab: SideTab) => void
  setConstraints: React.Dispatch<React.SetStateAction<ModificationConstraints>>
  setExporting: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setPanelOpen?: React.Dispatch<React.SetStateAction<boolean>>
  setWorkbenchDraftText: (text: string) => void
  stageDeliverable: boolean
  viewedPreview: StageVisual | null
  /** 导出文件名用 */
  projectName?: string | null
}

/** 工作台顶栏的导出与快捷操作：确认取得到最新整片后再发起下载并如实提示结果，处理快捷操作，并提供导出按钮与视图切换。 */
export function useWorkbenchExport({ constraints, deliverableLead, exporting, focusFeedback, openReview, setConstraints, setExporting, setNotice, setWorkbenchDraftText, stageDeliverable, viewedPreview, projectName = null }: UseWorkbenchExportArgs) {
  /* #25 导出互斥锁：exporting 是 state，按钮要等下一次渲染才会禁用；
     连点两下时第二次点击可能赶在渲染之前到达，只靠 disabled 挡不住重复下载。
     这里用同步的 ref 在发起 fetch 之前上锁，finally 里解锁。 */
  const inFlightRef = useRef(false)
  const runQuickAction = (action: (typeof quickActions)[number]) => {
    if (action.compare) {
      /* 只从当前项目真实存在的预览选择比较来源。 */
      openReview('versions')
      return
    }
    if (action.constraint) {
      const enabled = !constraints[action.constraint]
      const nextConstraints = { ...constraints, [action.constraint as keyof ModificationConstraints]: enabled }
      setConstraints(nextConstraints)
      /* 请求里的约束必须就是这次切换后的值：setConstraints 是异步的，
         直接读 constraints 闭包会拿到切换前的一份。 */
      setNotice('保留条件已更新，将随下一条意见发送。')
      return
    }
    if (action.prompt) { setWorkbenchDraftText(action.prompt); focusFeedback() }
  }

  /**
   * 下载最新可交付整片。
   *
   * <p>为什么不能只写一句「已开始下载」：<a download> 的点击是同步返回的，
   * 浏览器不会告诉我们文件有没有真的取到。目标不可达（后端没起、产物被清理、
   * 网络中断）时，界面照样提示「已开始下载」，用户去文件夹里却找不到东西 ——
   * 这正是「导出成功或失败时的实际行为」要核对的地方。</p>
   *
   * <p>所以先用一次 HEAD/GET 探测产物是否真的可读，确认后才触发下载；
   * 取不到就如实说取不到，并指出是哪个版本。</p>
   */
  /* RC10：原先只能导出最新版本。现在正在看某一版整片（含历史版本）就导出这一版，没在看整片时导出最新整片。 */
  const viewedFinal = viewedPreview && viewedPreview.tier === 'final' && !viewedPreview.stale && viewedPreview.media === 'video' && viewedPreview.file ? viewedPreview : null
  const exportTarget = viewedFinal ?? deliverableLead
  const exportLabel = exportTarget?.id === deliverableLead?.id ? '最新版本' : '正在看的历史版本'
  const exportDeliverable = async () => {
    /* 已有一次导出在途：直接忽略这次点击，不再发起第二次下载 */
    if (inFlightRef.current) return
    const target = exportTarget
    if (!target) {
      setNotice('这次制作还没有产出整片，没有可导出的文件。')
      return
    }
    if (!target.file) {
      setNotice(`v${target.revision} 的整片没有可下载的地址，无法导出。`)
      return
    }
    inFlightRef.current = true
    setExporting(true)
    try {
      /* 取字节、校验、发起下载统一走 downloadDeliverable（与「发布与验收」同一套行为与文案）。 */
      const result = await downloadDeliverable(target, exportFileName(projectName, target.revision, target.file))
      if (result.notified) return
      if (!result.ok) { setNotice(result.message); return }
      /* 正在看的不是整片（实时画面 / 试片）时，说明导出的是最新整片哪一版 */
      const viewing = viewedPreview && viewedPreview.id !== target.id
        ? `（当前画面是 ${versionBadgeLabel(viewedPreview)}，导出的是${target.id === deliverableLead?.id ? '最新整片' : '选中的历史整片'} ${versionItemLabel(target)}）`
        : ''
      setNotice(`${result.message}${viewing}`)
    } finally {
      inFlightRef.current = false
      setExporting(false)
    }
  }
  const previewExport = (
      <div className="wb-top-actions">
        <Tooltip>
          <TooltipTrigger asChild>
            <button className="wb-export" type="button" disabled={!stageDeliverable || exporting}
                    onClick={() => void exportDeliverable()}>
              <UiIcon icon={SemIcons.download} size="md" />{exporting ? '导出中…' : `导出${exportLabel}`}
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {stageDeliverable && deliverableLead
              ? `下载${exportTarget?.id === deliverableLead.id ? '最新产出的' : '当前正在看的历史'}整片（v${exportTarget?.revision}）。`
              : '这次制作还没有产出整片，没有可导出的文件。'}
          </TooltipContent>
        </Tooltip>
      </div>
  )
  const previewActions = <div className="wb-preview-actions">{previewExport}</div>
  return { previewActions, runQuickAction, exportDeliverable, exportTarget }
}
