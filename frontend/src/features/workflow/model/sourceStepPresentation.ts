import type { SourceStepView } from './sourceSkillWorkflow'
import { artifactViewKind } from './sourceSkillArtifacts'

/** Short labels are presentation only; the full source instruction remains available in details. */
export function sourceStepTitle(title: string): string {
  const brief = title.replace(/^站\s*\d+(?:\/\d+)?\s*/, '').split(/[（(：:]/)[0].trim()
  return brief || title
}

export function sourceStepOutputKind(step: Pick<SourceStepView, 'outputs' | 'artifacts'>): 'image' | 'video' | 'audio' | 'document' {
  const actual = step.artifacts.find(a => ['image', 'video', 'audio'].includes(artifactViewKind(a.path)))
  if (actual) return artifactViewKind(actual.path) as 'image' | 'video' | 'audio'
  const text = step.outputs.join(' ')
  if (/\.mp4|\.webm|成片|试片|小样|粗剪/.test(text)) return 'video'
  if (/\.png|\.jpg|样帧|设定图|联系表|草图|静帧/.test(text)) return 'image'
  if (/\.wav|\.mp3|音频|混音|配音|音效/.test(text)) return 'audio'
  return 'document'
}

export const SOURCE_OUTPUT_LABEL = { image: '画面与样图', video: '视频与审阅', audio: '声音素材', document: '文档与工程' } as const

export function sourceOutputLabel(value: string): string {
  const clean = value.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim()
  const names: Record<string,string> = {
    'index.html':'影片页面', 'kit.js':'页面绘制工具', 'lyrics.srt':'歌词时间轴', 'lyrics.js':'画面歌词数据',
    'song-analysis.json':'音乐分析', 'song.js':'节拍与段落数据', 'song.md':'歌曲与画风方案',
    'style.md':'风格参考', 'character.js':'角色绘制', 'sheet.html':'角色设定页', 'character-sheet.png':'角色设定图',
    'storyboard.md':'分镜脚本', 'storyboard.png':'分镜草图', 'DIRECTION.md':'创意方向', 'BRIEF.md':'创作需求',
    'plan.json':'制作计划', 'script.json':'讲解文案', 'timeline.json':'配音时间轴', 'sfx.json':'声音编排',
    'master.wav':'最终混音', 'render.mp4':'画面试片', 'final.mp4':'成片',
  }
  const name = clean.split('/').pop() ?? clean
  const described = clean.match(/^[\w./-]+\.(?:json|md|tsx?|jsx?|css|html|wav|mp3|mp4)\s+(.+)$/)?.[1]
  return names[name] ?? (described && /[\u3400-\u9fff]/.test(described) ? described : clean || value)
}
