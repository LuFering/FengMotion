import { useEffect, useState } from 'react'
import { skillWorkflowArtifactUrl, type SkillWorkflowArtifact } from '@/api/skillWorkflow'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { formatBytes } from '../model/sourceSkillWorkflow'
import { artifactViewKind, downloadArtifactSafely, readArtifactText } from '../model/sourceSkillArtifacts'
import '../styles/step-artifacts.css'

/** 步骤画布和工作台只从受控地址读成果，文本按纯文本显示，其他文件下载。 */
export function ArtifactPreview({ projectId, stepId, artifact }: {
  projectId: string | null
  stepId: string
  artifact: SkillWorkflowArtifact
}) {
  const kind = artifactViewKind(artifact.path)
  const name = artifact.path.split('/').pop() ?? artifact.path
  const url = projectId ? skillWorkflowArtifactUrl(projectId, stepId, artifact.path) : ''
  const [failed, setFailed] = useState(false)
  const [text, setText] = useState<{ text: string; truncated: boolean } | null>(null)
  const [downloadState, setDownloadState] = useState<'idle' | 'busy' | 'error'>('idle')
  useEffect(() => {
    if (kind !== 'text' || !url) return
    let active = true
    readArtifactText(url).then((value) => { if (active) setText(value) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [kind, url])
  if (!projectId) return <li className="ssw-artifact"><span>{name}</span></li>
  const download = async () => {
    setDownloadState('busy')
    try {
      await downloadArtifactSafely(url, name)
      setDownloadState('idle')
    } catch {
      setDownloadState('error')
    }
  }
  return (
    <li className="ssw-artifact" data-kind={kind} title={`${artifact.path} · ${artifact.sha256.slice(0, 10)}… · ${formatBytes(artifact.sizeBytes)}`}>
      {kind === 'image' && !failed
        ? <div className="ssw-artifact-media"><img src={url} alt={name} loading="lazy" onError={() => setFailed(true)} /></div>
        : kind === 'video'
          ? <div className="ssw-artifact-media"><video src={url} controls preload="metadata" onError={() => setFailed(true)} /></div>
          : kind === 'audio'
            ? <div className="ssw-artifact-audio"><audio src={url} controls preload="metadata" onError={() => setFailed(true)} /></div>
            : null}
      {kind === 'text' && text && (
        <pre className="ssw-artifact-text">{text.text}{text.truncated ? '\n…（只显示前 200 KB，完整内容请下载）' : ''}</pre>
      )}
      <div className="ssw-artifact-foot">
        <div className="ssw-artifact-meta">
          <b>{name}</b>
          <span>{formatBytes(artifact.sizeBytes)}{kind === 'file' ? ' · 需下载查看' : failed ? ' · 无法预览' : ''}</span>
        </div>
        <Button variant="ghost" size="xs" className="ssw-artifact-dl" aria-label={`${downloadState === 'error' ? '重试下载' : '下载'} ${name}`} disabled={downloadState === 'busy'} onClick={() => void download()}>
          <UiIcon icon={SemIcons.download} size="xs" />
          {downloadState === 'busy' ? '下载中…' : downloadState === 'error' ? '重试' : '下载'}
        </Button>
      </div>
    </li>
  )
}
