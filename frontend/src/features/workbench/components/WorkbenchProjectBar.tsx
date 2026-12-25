import type * as React from 'react'
import { useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import '@/features/workbench/components/console/console.css'
import { Button } from '@/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { HintTooltip } from '@/shared/ui/tooltip'
import { ProjectTile } from '@/shared/components/ProjectTile'
import type { ProjectSummary } from '@/features/project/model/projects'

export interface WorkbenchProjectBarProps {
  catalog: ProjectSummary[]
  editMode: boolean
  onBack: () => void
  onSwitchProject: (id: string) => void
  previewActions: React.JSX.Element
  project: ProjectSummary
  /** 项目菜单里的「项目要求」：打开创作要求弹窗 */
  onOpenBrief?: () => void
}

/** 工作台顶部的项目栏：返回入口、当前项目切换菜单，编辑态下附带预览操作。 */
export function WorkbenchProjectBar({ catalog, editMode, onBack, onSwitchProject, previewActions, project, onOpenBrief }: WorkbenchProjectBarProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [title, subtitle] = project.name.split(/\s+·\s+(.+)/u)
  return (
    <div className="wb-projectbar" data-editor={editMode}>
      <div className="wb-crumb">
        <HintTooltip label="回到我的创作" side="bottom" sideOffset={6}>
          <Button variant="ghost" size="icon-sm" className="wb-crumb-root" type="button" aria-label="回到我的创作" onClick={onBack}>
            <UiIcon icon={SemIcons.back} size="md" />
          </Button>
        </HintTooltip>
        <div className="wb-project-context">
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <HintTooltip enabled={!menuOpen} label={`当前项目：${project.name}`} meta="点击切换" side="bottom" sideOffset={6}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" className="wb-project-switch" aria-label={project.name}>
                  <span className="wb-project-name">{title}{subtitle && <span className="wb-project-subtitle">{subtitle}</span>}</span>
                  <UiIcon icon={SemIcons.collapse} className="wb-caret" />
                </Button>
              </DropdownMenuTrigger>
            </HintTooltip>
            <DropdownMenuContent className="wb-project-menu" align="start" sideOffset={6}>
              <DropdownMenuLabel>切换项目 · {catalog.length}</DropdownMenuLabel>
              {catalog.map((p) => (
                <DropdownMenuItem key={p.id} textValue={p.name} aria-current={p.id === project.id || undefined}
                                  onSelect={() => { if (p.id !== project.id) onSwitchProject(p.id) }}>
                  <ProjectTile name={p.name} size="sm" />
                  <span className="truncate flex-1">{p.name}</span>
                  {p.id === project.id && <UiIcon icon={SemIcons.check} size="sm" />}
                </DropdownMenuItem>
              ))}
              {onOpenBrief && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={onOpenBrief}>
                    <UiIcon icon={SemIcons.file} size="sm" />项目要求
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {editMode && <div className="wb-projectbar-actions">{previewActions}</div>}
    </div>
  )
}
