import { useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { projectMonogramOf, projectToneOf } from '@/shared/lib/projectVisual'
import type { ProjectSummary } from '@/features/project/model/projects'

export { projectMonogramOf, projectToneOf }

export function ProjectThumb({
  project,
  className,
}: {
  project: Pick<ProjectSummary, 'cover'> & Partial<Pick<ProjectSummary, 'id' | 'name'>>
  className?: string
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const src = project.cover && project.cover !== failedSrc ? project.cover : ''
  const monogram = !src && project.name ? projectMonogramOf(project.name) : ''
  const tone = monogram ? projectToneOf(project.id || project.name || '') : undefined

  return (
    <span
      className={className}
      data-tone={tone}
      data-monogram={monogram ? 'true' : undefined}
      aria-hidden="true"
    >
      {src ? (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailedSrc(src)} />
      ) : monogram ? (
        <span className="hm-thumb-mono">{monogram}</span>
      ) : (
        <UiIcon icon={SemIcons.film} size="sm" tone="dim" />
      )}
    </span>
  )
}
