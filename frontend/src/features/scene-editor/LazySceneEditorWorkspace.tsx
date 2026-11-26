import { lazy, Suspense, useState, type ComponentProps } from 'react'
import { ErrorBoundary } from '@/shared/components/ErrorBoundary'
import { editorLoadReason } from './model/loadError'
import type { SceneEditorWorkspace as Eager } from './SceneEditorWorkspace'

/* 场景编辑器连带 remotion 运行时、@remotion/player、@remotion/media 与 mediabunny。
   工作台只在进入编辑态时才需要它：这里按需加载，Props 与 SceneEditorWorkspace 完全一致。 */
const loadWorkspace = () => lazy(() => import('./SceneEditorWorkspace').then((m) => ({ default: m.SceneEditorWorkspace })))

export function LazySceneEditorWorkspace(props: ComponentProps<typeof Eager>) {
  /* React.lazy 会缓存第一次 import 的失败结果：重试必须换一个新的 lazy 实例，才会真的重新请求分包。 */
  const [Workspace, setWorkspace] = useState(loadWorkspace)
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <section className="se-workspace" aria-label="场景编辑器没能加载">
          <div className="fm-state fm-state-error" role="alert">
            <svg className="ui-icon fm-state-icon" aria-hidden="true">
              <use href="./assets/paba-icons.svg#circle-alert" />
            </svg>
            <b className="fm-state-title">场景编辑器没能加载</b>
            <p className="fm-state-body">{editorLoadReason(error)}</p>
            <div className="fm-state-actions">
              <button
                type="button"
                className="fm-state-action"
                onClick={() => {
                  setWorkspace(loadWorkspace)
                  reset()
                }}
              >
                重试
              </button>
              <button type="button" className="fm-state-action is-quiet" onClick={props.onClose}>
                返回工作台
              </button>
            </div>
          </div>
        </section>
      )}
    >
      <Suspense
        fallback={
          <section className="se-workspace" aria-label="正在打开场景编辑器" aria-busy="true">
            <div className="se-empty" role="status">
              <div className="se-empty-skel" aria-hidden="true">
                <span className="fm-skeleton-media" />
                <span className="fm-skeleton-line fm-skeleton-line-wide" />
                <span className="fm-skeleton-line" />
              </div>
            </div>
          </section>
        }
      >
        <Workspace {...props} />
      </Suspense>
    </ErrorBoundary>
  )
}
