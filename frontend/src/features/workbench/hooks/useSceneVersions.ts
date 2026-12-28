import { useCallback, useEffect, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { ProjectSceneState, ProjectSceneVersion } from '@/api/taskClient'
import { describeRestoreFailure, type RestoreFailure } from '@/features/workbench/model/restoreFailure'

/** 归类与兜底文案已抽到 model/restoreFailure.ts（纯函数，有单测）；类型从这里继续导出，保持冻结契约的导入路径不变。 */
export type { RestoreFailure }

/**
 * 场景版本历史与回退。
 *
 * <p><strong>为什么单独一个 hook</strong>：Workbench 已经很长，
 * 版本列表的读取、刷新、回退、错误归类是一组自洽的状态，
 * 塞回视图里会继续膨胀，也会让「回退成功后要刷新当前场景」这类联动散落各处。</p>
 *
 * <p><strong>回退成功后必须重新读当前场景</strong>：回退新增了一个版本，
 * 界面上显示的「场景版本 vN」如果不刷新，下一次提交就会带过期的 baseVersion，
 * 直接被后端 409 拒绝 —— 用户会以为回退把项目搞坏了。</p>
 */
export function useSceneVersions(projectId: string, onRestored?: (scene: ProjectSceneState) => void) {
  const [versions, setVersions] = useState<ProjectSceneVersion[]>([])
  const [loading, setLoading] = useState(Boolean(projectId))
  /** 读列表失败的原因是「读不到」，与「没有版本」必须区分开 */
  const [loadError, setLoadError] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<number | null>(null)
  const [failure, setFailure] = useState<RestoreFailure | null>(null)
  /** 回退成功后要告诉用户「这次回退产生了哪一版」，否则他只是看到列表变了 */
  const [lastRestored, setLastRestored] = useState<ProjectSceneVersion | null>(null)
  /* 组件卸载后不再 setState：回退与刷新都是异步的，卸载后写状态是 React 的经典告警来源 */
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  // 工作台按 projectId 挂载。回退、手动重试与后台刷新可能交错，只有最新请求能落地。
  const activeRead = useRef(0)
  const readVersions = useCallback(() => {
    if (!projectId) return Promise.resolve()
    const request = ++activeRead.current
    const current = () => alive.current && request === activeRead.current
    return studioHttpApi().task.sceneVersions(projectId)
      .then(items => {
        if (!current()) return
        setVersions(items)
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (!current()) return
        const message = error instanceof Error ? error.message.trim() : ''
        setLoadError(message || '暂时无法获取版本，请检查本机服务后重试。')
      })
      .finally(() => { if (current()) setLoading(false) })
  }, [projectId])

  const refresh = useCallback((silent = false) => {
    if (projectId && !silent) setLoading(true)
    return readVersions()
  }, [projectId, readVersions])

  useEffect(() => {
    void readVersions()
    return () => { activeRead.current += 1 }
  }, [readVersions])

  /**
   * 回退到指定版本。
   *
   * @param targetVersion 目标版本号
   * @param expectedVersion 界面当前看到的版本号，用于并发校验
   * @returns 是否成功
   */
  const restoreLock = useRef(false)
  const restore = useCallback(async (targetVersion: number, expectedVersion?: number) => {
    if (!projectId) return false
    if (restoreLock.current) return false
    restoreLock.current = true
    setRestoring(targetVersion)
    setFailure(null)
    try {
      const restored = await studioHttpApi().task.restoreSceneVersion(
        projectId, targetVersion, expectedVersion,
      )
      if (!alive.current) return false
      setLastRestored(restored)
      await refresh(true)
      /* 回退后重读当前场景：不刷新的话下一次修改会带过期 baseVersion 被 409 拒绝 */
      if (alive.current && onRestored) {
        try {
          const scene = await studioHttpApi().task.currentScene(projectId)
          if (alive.current) onRestored(scene)
        } catch {
          // 读当前场景失败不影响「回退已成功」这个事实，界面可稍后重试
        }
      }
      return true
    } catch (error) {
      if (alive.current) setFailure(describeRestoreFailure(error))
      return false
    } finally {
      restoreLock.current = false
      if (alive.current) setRestoring(null)
    }
  }, [projectId, refresh, onRestored])

  /** 清掉上一次的失败提示（用户改选其它版本时调用） */
  const clearFailure = useCallback(() => setFailure(null), [])

  return { versions, loading, loadError, restoring, failure, lastRestored, refresh, restore, clearFailure }
}

export type SceneVersionsHook = ReturnType<typeof useSceneVersions>
