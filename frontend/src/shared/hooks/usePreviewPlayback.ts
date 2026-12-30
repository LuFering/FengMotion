import { useLayoutEffect, useSyncExternalStore } from 'react'

interface Preview {
  projectId: string
  projectName: string
  playing: boolean
  seconds: number
  toggle: () => void
}

interface Source extends Preview {
  // 成片节点或实时预览握手返回的元数据对象；重载同一个地址也会换身份。
  identity: object | null
  ended: boolean
  background: boolean
}

// 只有一个工作台。前台登记正在播放的来源，跨页后才发布控件，暂停时保留同一来源。
let owner: Source | null = null
let playback: Preview | null = null
// 灵动岛机器人只关心播放与暂停。时间码仍由播放器控件单独订阅。
let session: Pick<Preview, 'projectId' | 'projectName' | 'playing'> | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function update(next: Source | null) {
  const previousProject = owner?.projectId
  owner = next
  const visible = next?.background ? next : null
  const seconds = visible ? Math.round(visible.seconds * 10) / 10 : 0
  if (session?.projectId !== visible?.projectId || session?.projectName !== visible?.projectName || session?.playing !== visible?.playing) {
    session = visible && { projectId: visible.projectId, projectName: visible.projectName, playing: visible.playing }
  } else if (previousProject === next?.projectId && playback?.playing === visible?.playing &&
      (playback?.seconds ?? 0) === seconds) return
  playback = visible && {
    projectId: visible.projectId, projectName: visible.projectName, playing: visible.playing, seconds,
    toggle: () => { if (owner?.identity === visible.identity) owner.toggle() },
  }
  for (const listener of listeners) listener()
}

export function usePublishPreview(projectId: string, read: () => Omit<Source, 'projectId'>) {
  useLayoutEffect(() => () => {
    if (owner?.projectId === projectId) update(null)
  }, [projectId])
  useLayoutEffect(() => {
    const source = { projectId, ...read() }
    const active = source.background
      ? owner?.projectId === projectId && owner.identity === source.identity
      : source.playing
    update(active && source.identity && !source.ended ? source : null)
  })
}

// 外壳只订阅归属，避免把帧刷新传给所有页面。
export function usePlaybackProjectId() {
  return useSyncExternalStore(subscribe, () => owner?.projectId ?? null, () => null)
}

export function usePreviewPlayback() {
  return useSyncExternalStore(subscribe, () => playback, () => null)
}

export function useIslandPlayback() {
  return useSyncExternalStore(subscribe, () => session, () => null)
}
