import { useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { ProjectSummary } from '@/features/project/model/projects'

export function ProjectThumb({ project, className }: { project: Pick<ProjectSummary, 'cover'>; className?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const src = project.cover && project.cover !== failedSrc ? project.cover : ''
  return (
    <span className={className} aria-hidden="true">
      {src ? (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailedSrc(src)} />
      ) : (
        <UiIcon icon={SemIcons.film} size="sm" tone="dim" />
      )}
    </span>
  )
}
