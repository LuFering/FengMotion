import { SemIcons, UiIcon, type IconSource } from './UiIcon'

/**
 * 导航图标映射 —— 统一接入 FengMotion「影棚圆角几何」图标体系。
 *
 * 语义校正：
 *   首页       home       MailX 风格圆角屋形（Home01Icon）
 *   我的创作    creations  自绘影棚场记板（FmCreationsIcon，取代旧聊天气泡）
 *   工作流     workflow   自绘汇流三节点（FmWorkflowIcon）
 *   资源库     library    自绘叠层素材架（FmLibraryIcon）
 *   我的素材    image      Hugeicons 图像画框
 *   参考片库    reference  自绘胶片接触印相（FmReferenceIcon）
 *   特效库     fx         自绘光学三棱镜折射（FmFxIcon，取代玩具感魔棒）
 *   社区       group      Hugeicons 双人轮廓
 *   设置       settings   Hugeicons 齿轮
 */
const NAV_ICON: Record<string, IconSource> = {
  house: SemIcons.home,
  creations: SemIcons.creations,
  'messages-square': SemIcons.creations,
  workflow: SemIcons.workflow,
  group: SemIcons.community,
  ellipsis: SemIcons.more,
  library: SemIcons.library,
  settings: SemIcons.settings,
  image: SemIcons.image,
  reference: SemIcons.reference,
  film: SemIcons.reference,
  fx: SemIcons.fx,
  'panels-top-left': SemIcons.fx,
  'send-box': SemIcons.pendingBox,
}

export function NavGlyph({
  name,
  active = false,
  className = '',
}: {
  name: string
  active?: boolean
  className?: string
}) {
  const glyph = NAV_ICON[name] ?? SemIcons.more
  return <UiIcon icon={glyph} size="lg" active={active} className={className} />
}

export function NavChevron({ className = '' }: { className?: string }) {
  return <UiIcon icon={SemIcons.chevronRight} size="sm" className={`nav-chevron ${className}`.trim()} />
}
