import { importFiles } from '@/features/assets/services/assetApiService'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { MemberPortrait } from '@/features/bots/components/BotParts'
import { getBotStoreSnapshot } from '@/features/bots/model/botStore'
import { maxExcerpt, type MemberTarget } from '@/features/bots/model/members'
import { primaryProfile } from '@/features/bots/services/memberProfiles'
import type { ProjectSummary } from '@/features/project/model/projects'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import type { IslandTarget } from './islandActivity'
import { fileKind, openIslandRepository, subtitleText, textTransfer, transferText } from './islandDelivery'
import './styles/island-drop.css'

interface Props {
  root: RefObject<HTMLDivElement | null>
  project?: ProjectSummary
  onOpenMember?: (target: MemberTarget, excerpt?: string) => void
  onOpenActivity?: (target: IslandTarget) => void
  onStart?: () => void
  onActive: (active: boolean) => void
}
type Slot = 'project' | 'library' | 'visual'
type Hint = 'discover' | 'subtitle' | 'github' | 'text'
interface Parcel { project?: ProjectSummary; files: File[] }

function recipient(projectId: string, templateId: 'subtitle' | 'visual'): MemberTarget {
  const member = primaryProfile(getBotStoreSnapshot().bots, templateId)
  return member ? { view: 'chat', projectId, botId: member.id } : { view: 'template', projectId, templateId }
}

async function subtitleDraft(file: File) {
  if (file.size > 2 * 1024 * 1024) throw new Error('字幕文件不能超过 2 MiB')
  const text = subtitleText(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  if (!text) throw new Error('找不到字幕正文，请检查 SRT 或 VTT 时间轴')
  if (text.length > maxExcerpt) throw new Error('字幕正文超过 20,000 字，请分段投递')
  return text
}

async function importMedia(files: File[], project?: ProjectSummary) {
  const { created, failed } = await importFiles(files, () => {}, { projectId: project?.id ?? null })
  if (created.length) window.dispatchEvent(new Event('fm-assets-imported'))
  const label = project ? '项目「' + project.name + '」' : '全局资源库'
  if (failed.length) toast(label + '成功 ' + created.length + ' 项，失败 ' + failed.length + ' 项。' + failed[0].name + ' · ' + failed[0].error)
  else toast('已导入 ' + created.length + ' 项素材到' + label)
}

const slotAt = (element: Element) => element.closest<HTMLElement>('[data-drop-slot]')?.dataset.dropSlot as Slot | undefined

/** 在岛内拦截文件，避免素材页的 window.drop 再导入一次。正文点名仍由 useIslandCrew 处理。 */
export function IslandDrop({ root, project, onOpenMember, onOpenActivity, onStart, onActive }: Props) {
  const [hint, setHint] = useState<Hint>()
  const [drag, setDrag] = useState<{ project?: ProjectSummary; x: number; slot?: Slot }>()
  const [parcel, setParcel] = useState<Parcel>()
  const [reading, setReading] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const destination = drag ?? parcel
  const active = !!destination || reading || !!hint && hint !== 'text'
  const generation = useRef(0)
  useLayoutEffect(() => {
    onActive(active)
    return () => onActive(false)
  }, [active, onActive])
  const close = () => {
    generation.current++
    setReading(false)
    setHint(undefined)
    setDrag(undefined)
    setParcel(undefined)
    root.current?.querySelector<HTMLButtonElement>('.fm-island-trigger')?.focus({ preventScroll: true })
  }

  const deliver = async ({ files, project }: Parcel, slot?: Slot) => {
    const operation = ++generation.current
    const kind = fileKind(files[0])
    if (files.some(file => fileKind(file) !== kind) || (kind === 'subtitle' && files.length !== 1)) {
      toast('请单独投递一份字幕，或一次投递多份媒体素材')
      return
    }
    if (kind === 'unsupported') { toast('请投递图片、视频、音频或 SRT、VTT 字幕'); return }
    if (kind === 'media' && !slot) { setParcel({ files, project }); return }
    setParcel(undefined)
    try {
      if (kind === 'media' && (slot === 'library' || slot === 'project' && project)) {
        await importMedia(files, slot === 'library' ? undefined : project)
        return
      }
      if (!project || !onOpenMember) { toast('请先打开项目再交给成员'); return }
      if (kind === 'subtitle') {
        const draft = await subtitleDraft(files[0])
        toast('仅提取字幕正文供小字断句，未带入时间码')
        onOpenMember(recipient(project.id, 'subtitle'), draft)
      } else {
        setReading(true)
        const { referenceDraft } = await import('@/features/bots/services/referenceDraft')
        const draft = await referenceDraft(files)
        if (operation === generation.current) onOpenMember(recipient(project.id, 'visual'), draft)
      }
    } catch (error) {
      if (operation !== generation.current) return
      toast(error instanceof TypeError && kind === 'subtitle' ? '请使用 UTF-8 编码的字幕文件'
        : error instanceof Error ? error.message : '投递失败，请重试')
    } finally {
      if (slot === 'visual' && operation === generation.current) setReading(false)
    }
  }

  const over = useEffectEvent((event: DragEvent) => {
    const data = event.dataTransfer
    if (!data || !(event.target instanceof Element)) return
    const inside = root.current?.contains(event.target)
    if (inside && event.type === 'dragenter' && (data.types.includes('Files') || textTransfer(data))) onStart?.()
    if (!data.types.includes('Files')) {
      if (!textTransfer(data)) return
      if (inside) {
        // 无项目时点名轨没有挂载，但导入技能仍可用。
        event.preventDefault()
        data.dropEffect = 'copy'
      }
      const link = data.types.includes('text/uri-list') || !project
      setHint(link ? 'github' : inside ? undefined : 'text')
      return
    }
    if (!inside) { setHint('discover'); setDrag(undefined); return }
    event.preventDefault()
    data.dropEffect = 'copy'
    const subtitle = Array.from(data.items).some(item => /^(text\/vtt|application\/x-subrip)$/.test(item.type))
      || (data.files.length === 1 && fileKind(data.files[0]) === 'subtitle')
    if (subtitle) { setHint('subtitle'); return }
    setHint(undefined)
    // 提示切成槽位时指针可能恰好压住按钮。原地松手只暂存，横移瞄准后才直接导入。
    const slot = drag && Math.abs(event.clientX - drag.x) >= 5 ? slotAt(event.target) : undefined
    setDrag(prev => !prev ? { project, x: event.clientX } : prev.slot === slot ? prev : { ...prev, slot })
  })

  const receive = useEffectEvent((event: DragEvent | ClipboardEvent) => {
    if (!(event.target instanceof Element) || event.target.closest('input, textarea, [contenteditable], [role=textbox]')) return
    const data = 'clipboardData' in event ? event.clipboardData : event.dataTransfer
    if (!data) return
    if (data.types.includes('Files') || textTransfer(data)) onStart?.()
    if (data.types.includes('Files')) {
      event.preventDefault()
      event.stopPropagation()
      const files = Array.from(data.files)
      if (!files.length) { toast('无法读取文件，请直接拖入媒体或字幕文件'); return }
      if (reading) { toast('正在读取参考素材，请稍候'); return }
      const slot = event.type === 'drop' && drag?.slot === slotAt(event.target) ? drag?.slot : undefined
      void deliver({ files, project: drag ? drag.project : project }, slot)
    } else if (textTransfer(data)) {
      const opened = openIslandRepository(transferText(data), onOpenActivity)
      if (opened || !project) {
        event.preventDefault()
        // 让点名轨的 drop 收尾。捕获阶段清空拖拽会在松手前卸下已选头像。
        if (event.type === 'paste') event.stopPropagation()
        setParcel(undefined)
        if (!opened) toast('请先打开项目再投递文稿')
      }
    }
  })

  const cancel = useEffectEvent((event: MouseEvent | KeyboardEvent) => {
    if (!active) return
    if (event instanceof KeyboardEvent ? event.key !== 'Escape' : !(event.target instanceof Element && event.target.closest('.fm-island-trigger'))) return
    event.preventDefault()
    event.stopPropagation()
    close()
  })
  useEffect(() => {
    const island = root.current
    if (!island) return
    const end = () => { setHint(undefined); setDrag(undefined) }
    const leave = (event: DragEvent) => { if (!event.relatedTarget) end() }
    const dismiss = (event: PointerEvent) => { if (!island.contains(event.target as Node)) setParcel(undefined) }
    const events = new AbortController()
    const capture = { capture: true, signal: events.signal }
    window.addEventListener('dragenter', over, capture)
    window.addEventListener('dragover', over, capture)
    window.addEventListener('dragleave', leave, capture)
    window.addEventListener('dragend', end, capture)
    // 原生文件拖放释放前保留槽位和项目快照。先读数据，再清除预览。
    window.addEventListener('drop', event => {
      if (event.target instanceof Node && island.contains(event.target)) receive(event)
      end()
    }, capture)
    window.addEventListener('blur', end, { signal: events.signal })
    window.addEventListener('pointerdown', dismiss, capture)
    island.addEventListener('paste', receive, capture)
    island.addEventListener('click', cancel, capture)
    window.addEventListener('keydown', cancel, capture)
    return () => events.abort()
  }, [root])
  useEffect(() => {
    if (!parcel) return
    // 等主行解除 inert 后再把键盘焦点交给第一个可用目标。
    const frame = window.requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[data-drop-slot]:enabled')?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [parcel])

  if (reading) return <span className="fm-drop-hint" role="status">正在本地读取参考素材…</span>
  if (hint === 'text') return <span className="fm-drop-outline" aria-hidden="true" />
  if (hint) return <span className="fm-drop-hint" role="status">
    {hint === 'subtitle' ? <><MemberPortrait portrait="subtitle" icon="scan" tone={3} size={24} />小字 · 松手预填字幕正文</>
      : hint === 'github' ? <><UiIcon icon={SemIcons.github} size="md" />GitHub 仓库交给析木</>
      : '拖到这里快速投递 · 字幕交给小字'}
  </span>
  if (!destination) return null
  const name = destination.project?.name
  const slots: { id: Slot; label: string; detail: string }[] = [
    { id: 'project', label: '项目素材', detail: name ? '放入项目素材 ' + name : '请先打开项目' },
    { id: 'library', label: '全局资源库', detail: '存入全局资源库' },
    { id: 'visual', label: '小帧分析', detail: name ? '小帧分析参考 · 仅预填本地取样数据' : '请先打开项目' },
  ]
  return <div className="fm-drop-tray" ref={panel} role="group" aria-label="选择投递位置" data-dragging={!!drag}>
    {slots.map(({ id, label, detail }) =>
      <Button key={id} variant="ghost" data-drop-slot={id} data-active={drag?.slot === id}
        aria-label={detail} disabled={id !== 'library' && !destination.project}
        onClick={() => { if (parcel) void deliver(parcel, id) }}>
        {id === 'visual' ? <MemberPortrait portrait="visual" icon="scan" tone={1} size={24} />
          : <UiIcon icon={id === 'library' ? SemIcons.library : SemIcons.folderPlus} size="sm" />}
        <span>{id === 'project' && name ? '项目 · ' + name : label}</span>
      </Button>)}
    {parcel && <Button variant="ghost" className="fm-drop-cancel" aria-label="放弃文件" onClick={close}>
      <UiIcon icon={SemIcons.close} size="sm" />
    </Button>}
  </div>
}
