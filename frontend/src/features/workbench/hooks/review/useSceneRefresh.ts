import type { Dispatch, SetStateAction } from 'react'
import type { ProjectSceneState } from '@/api/taskClient'
import type { useSceneVersions } from '@/features/workbench/hooks/useSceneVersions'
import type { useAgentTasks } from '@/features/creation/hooks/useAgentTasks'

/**
 * 重新读取项目当前场景。
 *
 * <p>为什么提交成功后必须重读：后端在渲染成功时把新场景提交为新版本。
 * 界面若不重读，手里的 version 还是旧的，下一次提交会被 409 打回，
 * 用户会以为「刚改完就不能再改了」。</p>
 */
export function useSceneRefresh({ projectId, sceneVersions, setCurrentSceneState, setNotice, tasks }: {
  projectId: string
  sceneVersions: ReturnType<typeof useSceneVersions>
  setCurrentSceneState: Dispatch<SetStateAction<ProjectSceneState | null>>
  setNotice: Dispatch<SetStateAction<string>>
  tasks: ReturnType<typeof useAgentTasks>
}) {
  /**
   * @param reason 触发原因，用于区分展示（成功 / 其它）
   */
  const refreshCurrentScene = async (reason: string) => {
    const probe = await tasks.currentScene(projectId)
    if (!probe.scene) return
    setCurrentSceneState(probe.scene)
    /* 每次场景变化都顺手刷新版本列表：用户改完立刻点开历史，
       就该看到刚产生的这一版。等打开面板才去读会慢一拍，还可能读到旧列表。 */
    void sceneVersions.refresh(true)
    if (reason === 'completed') {
      /* 成功时给一句确认，让用户知道界面上的场景确实已经换成新的了 */
      setNotice(`场景已更新到版本 ${probe.scene.version}`)
    }
  }
  return { refreshCurrentScene }
}
