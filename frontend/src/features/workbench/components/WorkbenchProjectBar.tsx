import type * as React from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import '@/features/workbench/components/console/console.css'
import { Button } from '@/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { ProjectTile } from '@/shared/components/ProjectTile'
import type { ProjectSummary } from '@/features/project/model/projects'

export interface WorkbenchProjectBarProps {
  catalog: ProjectSummary[]
  editMode: boolean
  onBack: () => void
  onSwitchProject: (id: string) => void
  previewActions: React.JSX.Element
  project: ProjectSummary
  /** 项目菜单里的「创作要求」：打开覆盖在控制台上的抽屉 */
  onOpenBrief?: () => void
}

/** 工作台顶部的项目栏：当前项目胶囊及切换项目菜单，编辑态下附带预览操作。 */
export function WorkbenchProjectBar({ catalog, editMode, onBack, onSwitchProject, previewActions, project, onOpenBrief }: WorkbenchProjectBarProps) {
  const [title, subtitle] = project.name.split(/\s+·\s+(.+)/u)
  return (
    <div className="wb-projectbar" data-editor={editMode}>
      <div className="wb-crumb">
        <Button variant="ghost" size="icon-sm" className="wb-crumb-root" type="button" aria-label="回到我的创作" title="回到我的创作" onClick={onBack}>
          <UiIcon icon={SemIcons.back} size="md" />
        </Button>
        <div className="wb-project-context">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" className="wb-project-switch" aria-label={project.name} title={`当前项目：${project.name}，点击切换项目`}>
                <span className="wb-project-name">{title}{subtitle && <span className="wb-project-subtitle">{subtitle}</span>}</span>
                <UiIcon icon={SemIcons.collapse} className="wb-caret" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="wb-project-menu" align="start" sideOffset={6}>
              <DropdownMenuLabel>切换项目 · {catalog.length}</DropdownMenuLabel>
              {catalog.map((p) => (
                <DropdownMenuItem key={p.id} textValue={p.name} aria-current={p.id === project.id || undefined}
                                  onSelect={() => { if (p.id !== project.id) onSwitchProject(p.id) }}>
                  <ProjectTile name={p.name} size="sm" />
                  <span className="truncate flex-1">{p.name}</span>
                  {p.totalClips > 0 && <small>{p.doneClips}/{p.totalClips} 场</small>}
                  {p.id === project.id && <UiIcon icon={SemIcons.check} size="sm" />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              {onOpenBrief && <DropdownMenuItem onSelect={onOpenBrief}>
                <UiIcon icon={SemIcons.file} size="sm" />创作要求
              </DropdownMenuItem>}
              <DropdownMenuItem onSelect={onBack}><UiIcon icon={SemIcons.folder} size="sm" />全部项目</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {editMode && <div className="wb-projectbar-actions">{previewActions}</div>}
    </div>
  )
}
