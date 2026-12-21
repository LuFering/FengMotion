import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'

/**
 * 工具名 → 图标。
 *
 * 为什么每个任务要有图标：网页搜索那块的标题有一个放大镜，任务列表没有，
 * 两块并排时一眼就能看出「一个是检索、一个是执行」；但任务列表内部
 * bash / read / write / web_fetch 之间完全没有区分，只能靠读文字。
 *
 * 图标统一走 UiIcon + SemIcons（与 WebSearchTrace 的放大镜同一来源），
 * 不再手写内联 SVG，两种图标自然同线宽。
 */
export function ToolIcon({ name, className }: { name: string; className?: string }) {
  const n = name.toLowerCase()
  /* className 由 TaskList 传入（.tl-task-icon，负责 16px 盒与颜色）；
     .tl-task-svg 负责线宽与填充。两个都要，否则图标没有尺寸约束。 */
  const cls = `tl-task-svg${className ? ` ${className}` : ''}`

  /* 终端 / 命令 */
  if (n.includes('bash') || n.includes('shell') || n.includes('pwsh') || n.includes('terminal') || n === 'commandexecution' || n === 'exec_command') {
    return <UiIcon icon={SemIcons.terminal} size="sm" className={cls} />
  }
  /* 看图 / 视觉检查 */
  if (n === 'read_image' || n === 'imageview' || n === 'view_image' || n === 'imagegeneration') {
    return <UiIcon icon={SemIcons.image} size="sm" className={cls} />
  }
  /* 读文件 */
  if (n === 'read' || n.includes('read_file') || n.includes('readfile')) {
    return <UiIcon icon={SemIcons.fileText} size="sm" className={cls} />
  }
  /* 写 / 编辑文件 */
  if (n === 'write' || n.includes('write') || n.includes('edit') || n.includes('str_replace') || n === 'filechange' || n === 'apply_patch') {
    return <UiIcon icon={SemIcons.edit} size="sm" className={cls} />
  }
  /* 抓网页 */
  if (n.includes('fetch') || n.includes('http') || n.includes('url')) {
    return <UiIcon icon={SemIcons.globe} size="sm" className={cls} />
  }
  /* 目录 / 列文件 */
  if (n.includes('ls') || n.includes('dir') || n.includes('glob') || n.includes('list')) {
    return <UiIcon icon={SemIcons.folder} size="sm" className={cls} />
  }
  /* 搜索类（理论上已被 WebSearchTrace 拿走，兜底） */
  if (n.includes('search') || n.includes('grep') || n.includes('find')) {
    return <UiIcon icon={SemIcons.search} size="sm" className={cls} />
  }
  /* 兜底：一个信息图标，不编造含义，也不是裸圆点 */
  return <UiIcon icon={SemIcons.info} size="sm" className={cls} />
}

/**
 * 「思考」任务的图标。
 *
 * <p>思考不是工具调用，但它和工具步骤同处一张任务列表；不给图标时，
 * 工具行前面都有图标、唯独思考行前面空一格，看起来像渲染漏了。</p>
 */
export function ThinkingIcon({ className }: { className?: string }) {
  return <UiIcon icon={SemIcons.chat} size="sm" className={`tl-task-svg${className ? ` ${className}` : ''}`} />
}
