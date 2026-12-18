import type * as React from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { File01, Folder, MessageSquare01 } from '@untitledui/icons'
import '@/features/workbench/components/console/console.css'
import { Button } from '@/shared/ui/button'
import { ProjectTile } from '@/shared/components/ProjectTile'
import type { ProjectSummary } from '@/features/project/model/projects'

export interface WorkbenchProjectBarProps {
  catalog: ProjectSummary[]
  editMode: boolean
  onBack: () => void
  onSwitchProject: (id: string) => void
  /** 控制台（对话列）是否打开；窄窗下控制台是抽屉，项目栏右侧给出开合入口 */
  panelOpen?: boolean
  onTogglePanel?: () => void
  previewActions: React.JSX.Element
  project: ProjectSummary
  setSwitchOpen: React.Dispatch<React.SetStateAction<boolean>>
  switchOpen: boolean
  switchRef: React.RefObject<HTMLDivElement | null>
  /** 项目菜单里的「创作要求」：打开覆盖在左栏上的抽屉 */
  onOpenBrief?: () => void
}

/** 工作台顶部的项目栏：当前项目胶囊及切换项目菜单，编辑态下附带预览操作。 */
export function WorkbenchProjectBar({ catalog, editMode, onBack, onSwitchProject, panelOpen = true, onTogglePanel, previewActions, project, setSwitchOpen, switchOpen, switchRef, onOpenBrief }: WorkbenchProjectBarProps) {
  return (
    <div className="wb-projectbar" data-panel={panelOpen ? 'open' : 'closed'} data-editor={editMode}>
      {/* 左上角不再放「返回我的创作」和「项目内容与进度」两个孤立方按钮：
          返回有左侧导航「我的创作」常驻，抽屉入口收进了项目标识胶囊的菜单 ——
          顶栏左侧只留一处「我在哪个项目」，视线不用先在一排按钮里找位置。 */}
      <div className="wb-crumb">
        <button className="wb-crumb-root" type="button" title="回到我的创作" onClick={onBack}>我的创作</button>
        <span className="wb-crumb-sep" aria-hidden="true">/</span>
        <div className="wb-project-context" ref={switchRef} data-open={switchOpen ? '' : undefined}>
          <button className="wb-project-switch" type="button"
                  aria-expanded={switchOpen} aria-haspopup="menu"
                  title={`当前项目：${project.name}，点击切换项目`}
                  onClick={() => setSwitchOpen((v) => !v)}>
            <span className="wb-project-name">{project.name}</span>
            <UiIcon icon={SemIcons.collapse} className="wb-caret" />
          </button>
          {switchOpen && (
            <div className="wb-switch-menu" role="menu">
              <div className="wb-switch-head">
                <span>切换项目</span>
                <span className="fw-count">{catalog.length}</span>
              </div>
              {catalog.map((p) => (
                <button key={p.id} type="button" role="menuitem"
                        aria-current={p.id === project.id ? 'true' : undefined}
                        onClick={() => { setSwitchOpen(false); if (p.id !== project.id) onSwitchProject(p.id) }}>
                  <ProjectTile name={p.name} size="sm" />
                  <span className="wb-menu-project">
                    <b className="truncate">{p.name}</b>
                    <small>{p.doneClips}/{p.totalClips} 场</small>
                  </span>
                  {p.id === project.id && <UiIcon icon={SemIcons.check} className="size-3.5 wb-menu-check" />}
                </button>
              ))}
              {/* 「项目空间」那四个页签（概览/产物/内容/资料）已按作者要求移除：
                  菜单只负责「换哪个项目」，不要再塞第二种导航 ——
                  两类操作混在一个下拉里，用户点之前不知道会换项目还是换页。 */}
              {onOpenBrief && (
                <button type="button" role="menuitem" className="wb-switch-all"
                        onClick={() => { setSwitchOpen(false); onOpenBrief() }}>
                  <UiIcon icon={File01} className="size-3.5" />创作要求
                </button>
              )}
              <button type="button" role="menuitem" className="wb-switch-all"
                      onClick={() => { setSwitchOpen(false); onBack() }}>
                <UiIcon icon={Folder} className="size-3.5" />全部项目
              </button>
            </div>
          )}
        </div>
        {/* 不再挂「/ 场景版本 vN」面包屑：正在看的版本由画面列顶栏的版本菜单负责，
            这里再写一遍是重复信息，也让顶栏读起来像一条固定的路径。 */}
      </div>
      {editMode && <div className="wb-projectbar-actions">{previewActions}</div>}
      {/* 窄窗（≤900px）下控制台是浮在画面上的抽屉：这里是它唯一常驻的开合入口，
          宽屏下控制台与画面并排，此按钮由样式隐藏。 */}
      {onTogglePanel && !editMode && (
        <div className="wb-projectbar-console">
          <Button type="button" variant="ghost" size="sm" className="wb-console-toggle"
                  aria-pressed={panelOpen} aria-label={panelOpen ? '收起控制台' : '显示控制台'}
                  title={panelOpen ? '收起控制台' : '显示控制台'}
                  onClick={onTogglePanel}>
            <UiIcon icon={MessageSquare01} className="size-3.5" />
            <span>{panelOpen ? '收起控制台' : '控制台'}</span>
          </Button>
        </div>
      )}
    </div>
  )
}
