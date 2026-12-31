/**
 * 导航结构 —— 扁平，按用户视角命名。
 *
 * 与 paba 的区别：paba 是扁平的（4 主项 + 一个「创作工具」标签）。
 * 本产品导航对齐产品三层定位（工作流 / 创作知识 / 普通素材）+ 创作动线：
 *   首页 —— 起活儿（想法入口、画面库）
 *   我的创作 —— 视频任务列表，进任务后切编排/时序/交付等子视图
 *   工作流 —— 制作方案的定义与复用（怎么做）
 *   特效库 / 参考片库 —— 创作知识（实现方法 / 创作依据）
 *   我的素材 —— 普通素材的导入与整理
 * 设置在侧栏底部；纠错记录先嵌入 AI 执行过程，不占一级导航。
 */

export type ViewId =
  | 'home'
  | 'production'
  | 'assets'
  | 'render'
  | 'environments'
  | 'knowledge'
  | 'reference'
  | 'methods'
  | 'bots'
  | 'conversation'
  | 'community'

export interface NavLeaf {
  id: ViewId
  label: string
  /** paba 雪碧图符号名 */
  icon: string
  /** 抽屉里的补充说明 */
  hint?: string
}

export interface NavNode {
  /** 有 children = 可展开的分组；没有 = 直接跳转的叶子 */
  id?: ViewId | '__library'
  label: string
  icon: string
  children?: NavLeaf[]
  /** 尚未开发的占位项：渲染成按钮，点击只提示 */
  placeholder?: boolean
  /** 库入口：点击打开抽屉而不是跳转 */
  library?: boolean
}

/**
 * 导航结构 —— 按用户视角命名，对应产品的三层定位：
 *   工作流（怎么做）· 创作知识（特效库/参考片库：依据与方法）· 普通素材（我的素材）
 * 项目内子视图（编排/时序/交付）不占全局导航，从「我的创作」进入任务后切换。
 */
/**
 * 三个「库」收进一个「资源库」入口 —— 导航栏只放「去哪做」，
 * 三个库是「拿什么做」，属于同一类资源。
 *
 * 为什么不是可展开分组：分组展开会在栏里多占三四行，而收起态只有 68px，
 * 字号已经压到 9px；改成点开抽屉，宽度不受导航栏限制，还能放描述。
 */
export const LIBRARY_VIEWS: NavLeaf[] = [
  { id: 'assets',     label: '我的素材', icon: 'image',     hint: '自己的图片 / 视频 / 音频' },
  { id: 'reference',  label: '参考片库', icon: 'reference', hint: '参考片段、运镜与节奏' },
  { id: 'environments', label: '环境', icon: 'layers', hint: '复用已授权目录与预览地址' },
  { id: 'knowledge',  label: '特效库',   icon: 'fx',        hint: '特效 / 转场 / 动画做法' },
]

export const NAV: NavNode[] = [
  { id: 'home',         label: '首页',     icon: 'house' },
  { id: 'conversation', label: '我的创作', icon: 'creations' },
  { id: 'methods',      label: '工作流',   icon: 'workflow' },
  { id: 'bots',         label: 'Bot',      icon: 'bot' },
  /* 库入口：点击打开抽屉，不直接跳转 */
  { id: '__library',    label: '资源库',   icon: 'library', library: true },
  /* 社区：尚未开发，占位。点它只提示，不跳转 ——
     放一个能点却没内容的页面比放个图标更让人困惑。 */
  { id: 'community',    label: '社区',     icon: 'group', placeholder: true },
]

/**
 * 当前视图在侧栏上归哪一项高亮。
 * 工作台（production）与发布与验收（render）是从「我的创作」进项目后的子视图，
 * 不占一级导航；不做归属映射时，进工作台后侧栏一项都不亮，用户看不出自己在哪个大区。
 * 三个库归「资源库」。返回 null = 没有对应项。
 */
export function navOwnerOf(view: ViewId): ViewId | '__library' | null {
  if (view === 'production' || view === 'render') return 'conversation'
  if (LIBRARY_VIEWS.some((v) => v.id === view)) return '__library'
  return NAV.some((n) => n.id === view) ? view : null
}

/** 扁平导航，无可展开分组 */
export const DEFAULT_EXPANDED: string[] = []

/** 「创作资产」在哪个组里也有入口（同一个 ViewId，项目内是过滤视图） */
export const CONTEXT_VIEWS: ViewId[] = ['assets']

export const VIEW_META: Record<ViewId, { title: string; hint: string }> = {
  home:       { title: '首页', hint: '从一句话开始' },
  production: { title: '制作工作台', hint: '监看画面、时间线与 AI 对话' },
  assets:     { title: '我的素材', hint: '自己的图片/视频/音频/生成文件，导入与复用' },
  render:     { title: '发布与验收', hint: '能交付什么、缺什么、验收结果' },
  environments: { title: '环境源库', hint: '管理可复用的本机来源' },
  knowledge:  { title: '特效库', hint: '特效/场景设计/转场/动画的实现方法，供工作流检索调用' },
  reference:  { title: '参考片库', hint: '参考视频的画面段、机位运动、节奏与风格知识' },
  methods:    { title: '工作流', hint: '制作方案：步骤、节点、提示词与检查要求' },
  bots:       { title: 'Bot', hint: '自动化创作 Bot：脚本编写、字幕排版、运行状态与 Harness 调用' },
  conversation: { title: '我的创作', hint: '项目列表：选择或新建项目进入工作台' },
  community:  { title: '社区', hint: '分享与交流（规划中）' },
}
