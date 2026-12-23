import { UPLOAD_PURPOSE_LABEL } from '@/features/chat/model/uploadPurpose'
import type { SourceStepView } from './sourceSkillWorkflow'
import { artifactViewKind } from './sourceSkillArtifacts'

/** 展示层短标题：保留原步骤含义，完整原文留在 title 与详情抽屉里。 */
export function sourceStepTitle(title: string): string {
  const brief = title.replace(/^站\s*\d+(?:\/\d+)?\s*/, '').split(/[（(：:]/)[0].trim()
  return brief || title
}

export type SourceOutputKind = 'image' | 'video' | 'audio' | 'document'

export function sourceStepOutputKind(step: Pick<SourceStepView, 'outputs' | 'artifacts'>): SourceOutputKind {
  const actual = step.artifacts.find((a) => ['image', 'video', 'audio'].includes(artifactViewKind(a.path)))
  if (actual) return artifactViewKind(actual.path) as SourceOutputKind
  const text = step.outputs.join(' ')
  if (/\.mp4|\.webm|成片|试片|小样|粗剪|导出全片/.test(text)) return 'video'
  if (/\.png|\.jpg|\.jpeg|\.webp|样帧|样图|设定图|联系表|接触表|草图|静帧|海报|封面/.test(text)) return 'image'
  if (/\.wav|\.mp3|音频|混音|配音|音效|配乐|曲目|响度/.test(text)) return 'audio'
  return 'document'
}

export const SOURCE_OUTPUT_LABEL: Record<SourceOutputKind, string> = {
  image: '画面与样图',
  video: '视频与审阅',
  audio: '声音与配乐',
  document: '策划与工程',
}

const EXACT_OUTPUT_NAMES: Record<string, string> = {
  'index.html': '影片页面',
  'kit.js': '页面绘制工具',
  'lyrics.srt': '歌词时间轴',
  'lyrics.js': '画面歌词数据',
  'song-analysis.json': '音乐分析',
  'song.js': '节拍与段落数据',
  'song.md': '歌曲与画风方案',
  'style.md': '风格参考文档',
  'character.js': '角色绘制代码',
  'sheet.html': '角色设定页',
  'character-sheet.png': '角色设定图',
  'storyboard.md': '分镜脚本',
  'storyboard.png': '分镜草图',
  'DIRECTION.md': '创意方向方案',
  'BRIEF.md': '创作需求文档',
  'plan.json': '制作计划',
  'script.json': '讲解文案',
  'timeline.json': '配音时间轴',
  'sfx.json': '声音编排清单',
  'master.wav': '最终混音',
  'render.mp4': '画面试片',
  'final.mp4': '最终成片',
  'visual_720.mp4': '720p 无声预览片',
  'sheet.png': '关键帧联系表',
  'poster.png': '首帧海报',
  'try.mp4': '试看样片',
  'mv-r1.mp4': '首版 MV 成片',
  'sketches/': '分镜草图集',
  'frames/': '逐帧渲染序列',
}

const PATTERN_OUTPUT_LABELS: Array<[RegExp, string]> = [
  [/plan\.json\s*的\s*scope/i, '工程范围与规格'],
  [/plan\.json\s*的\s*audio\.music/i, '配乐与节拍对位表'],
  [/audio-selection\.json\s*的\s*music/i, '配乐选材记录'],
  [/audio-selection\.json\s*的\s*sfx/i, '音效素材许可与来源'],
  [/^assets\/music\.wav\s*或/i, '配乐音频（生成或自备）'],
  [/^BRIEF\b.*修改范围/i, '创作需求或修改范围'],
  [/^DIRECTION\.md\s*[：:]/i, '创意方向与逐秒镜头表'],
  [/^DIRECTION\.md\s+问题模板/i, '创意方向问题模板'],
  [/^feature-evidence\b/i, '产品功能证据表'],
  [/^style-audit\.md\b/i, '设计依赖与风格审计'],
  [/^integration\.config\.mjs\b/i, '组件别名与解析配置'],
  [/编译后的\s*src\/product\.css/i, '编译后产品样式表'],
  [/component-usage\.json/i, '原组件复用证据'],
  [/component-imports\.json/i, '组件构建导入图'],
  [/^src\/shots\b/i, '逐镜头视图与构建脚本'],
  [/evidence\/stills/i, '每镜头多时刻静帧'],
  [/sfx_landmarks\.py/i, '音效实测落点与电平'],
  [/audio-mix\.json/i, '混音与响度报告'],
  [/renders\/final\.mp4/i, '正式导出全片'],
  [/public\/poster\.png/i, '首帧海报图'],
  [/covers\/cover-/i, '发布封面图'],
  [/delivery-check\.json/i, '交付自动检查报告'],
  [/out\/check\.json/i, '镜头表自动校验'],
  [/out\/sheet\.png/i, '全片关键帧联系表'],
  [/out\/visual_720\.mp4/i, '720p 无声预览片'],
  [/styles\/<画风>\.html/i, '候选画风样式页'],
  [/styles\/<画风>\.png/i, '候选画风样图'],
  [/song\.md\s+画风/i, '选定画风记录'],
  [/mv\/index\.html\s+镜头表/i, '影片镜头编排表'],
  [/mv\/index\.html\s+整片/i, '完整影片工程'],
  [/^review\/\s*接触表/i, '自检联系表与逐帧图'],
  [/^mv-r2\.mp4/i, '新版修订成片'],
  [/^film\.js\s+镜头表/i, '影片镜头表（film.js）'],
  [/^mix\.py\s+--check/i, '混音响度校验结果'],
]

/**
 * 把接入说明里带路径或代码片段的产物声明，转为干净可读的中文短标签（仅展示层）。
 * 绝不截出「的 scope…」「的 music 项」这类破损残句；完整原文仍保留在 title 与详情抽屉。
 */
export function sourceOutputLabel(value: string): string {
  const raw = value.trim()
  if (!raw) return ''
  for (const [pattern, label] of PATTERN_OUTPUT_LABELS) {
    if (pattern.test(raw)) return label
  }
  const clean = raw.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim()
  if (EXACT_OUTPUT_NAMES[clean]) return EXACT_OUTPUT_NAMES[clean]
  const basename = clean.endsWith('/') ? clean : (clean.split('/').pop() ?? clean)
  if (EXACT_OUTPUT_NAMES[basename]) return EXACT_OUTPUT_NAMES[basename]

  // "path/file.ext 中文说明"：避免把「的 xxx」「或 xxx」截成无主语残句
  const fileWithDesc = clean.match(/^[\w./<>-]+\.(?:json|md|tsx?|jsx?|mjs|cjs|css|html|py|wav|mp3|mp4|png|jpg|webp|srt)\s+(.+)$/i)
  if (fileWithDesc) {
    const rest = fileWithDesc[1].trim()
    if (/^(?:的|或|与|和|及|等)\s*/.test(rest)) {
      const stripped = rest.replace(/^(?:的|或|与|和|及|等)\s*/, '').trim()
      if (stripped && /[\u3400-\u9fff]/.test(stripped) && !/^[a-z0-9_./[\]-]+$/i.test(stripped)) {
        return stripped
      }
      return clean
    }
    if (/[\u3400-\u9fff]/.test(rest)) return rest
  }

  return clean || raw
}

export function stepFileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function purposeTagText(purpose: string | undefined, name: string): string {
  const ext = stepFileExtension(name)
  if (ext === 'srt') return '字幕'
  if (ext === 'lrc') return '歌词'
  if (purpose === 'information' || ext === 'md' || ext === 'txt') return '资料'
  if (purpose === 'reference') return UPLOAD_PURPOSE_LABEL.reference
  if (purpose === 'audio') return UPLOAD_PURPOSE_LABEL.audio
  return UPLOAD_PURPOSE_LABEL.visual
}

export type StepSaveState = 'pending' | 'saved' | 'error'

/** 技能步骤画布的保存状态文案：只有确实落盘才显示已保存；失败必须明确说明并可重试（#19）。 */
export function stepSaveStatus(pending: boolean, error: string): { state: StepSaveState; text: string } {
  const detail = error.trim()
  if (pending) return { state: 'pending', text: '保存中…' }
  if (detail) return { state: 'error', text: `保存失败：${detail}` }
  return { state: 'saved', text: '已保存' }
}
