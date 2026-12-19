# 统一设计系统（design-system）

> 基线：FengMotion v0.2.0（`feat/ui-v0.2.0`，2026-12-19）。
> **本文件是现行硬约束，不是建议。** 以 `src/index.css`、`src/styles/tokens.css`、`src/styles/theme-v3.css`、`src/styles/brand.css` 为唯一代码真相源；新增或修改界面只允许使用此处定义的 token、字阶与共享控件。
> 参考产品只借结构、层级与交互逻辑，不搬用其品牌皮肤或无关功能。

## 〇、样式分层与加载顺序

入口 `src/index.css` 的加载顺序为唯一约束，禁止新建跨页「全局打磨层」或平行样式体系：

| 层 | 文件 | 职责与边界 |
|---|---|---|
| 样式引擎与暗色变体 | `src/index.css` | Tailwind v4 + `@custom-variant dark (&:is([data-theme="dark"] *, .dark *))` + `@theme inline`（语义颜色与 shadcn 映射）+ 禁用图片原生拖拽 |
| 历史底座 | `src/styles/paba/app-slim.css` | 旧底座，**只读**，不再新增规则 |
| 全局品牌与主题 | `src/styles/brand.css` | `light / dark / tactile` 三套全局色板、纸面层级阴影、`color-mix` 选中派生令牌、品牌锁定、全站隐藏滚动条（`scrollbar-width: none !important`）、`.ico-status` 与 `.wf-press` |
| 数值尺度 | `src/styles/tokens.css` | 间距、6 档字阶、4 档圆角、控件高度、动效时长/曲线、`@media (forced-colors: active)` 兜底 |
| 页面层统一令牌 | `src/styles/theme-v3.css` | 按 `html[data-theme]` 为 `.mya / .wfl / .fxlib / .fx-modal / .fx-wf / .fx-cmp / .rfc / .rf-page / #pane-flow` 定义一次，含切主题 `.theme-switching` 瞬切开关 |
| 共享组件样式 | `src/styles/fm-components.css`、`src/styles/fm-page.css` | 状态点/标签、共享空/载/错态、搜索框等基础承载 |
| 页面专用样式 | `src/features/<页>/styles/*` | 只调本页布局与作用域内覆盖，禁止越界覆盖其他页面 |

## 一、三套主题与颜色约束

- 页面文件**不得**重定义全局颜色变量或硬编码十六进制色值；新增颜色须写入 `brand.css` / `theme-v3.css` 并同步给三套主题赋值。
- 品牌主色独立于 shadcn 的 `--accent`（悬停底色），不覆盖其语义。

### 1.1 三主题核心取值

| 语义变量 | 暖纸浅色 `light`（默认启动基线） | 深色中性面 `dark` | 触感纸本 `tactile` |
|---|---|---|---|
| `--bg` | `#F2F1ED` | `#0a0b0e` | `#e6e1d5` |
| `--surf` / `--panel` | `#FFFFFF` | `#16171d` | `#eae6da` |
| `--hole` / `--panel2` | `#F6F5F2` | `#101116` | `#ddd8c9` |
| `--line` | `#E7E5DF` | `rgba(255,255,255,.07)` | `rgba(34,35,31,.18)`（页面层 `.16`） |
| `--line2` | `#D7D5CE` | `#34353f` | `#22231f` |
| `--fg` / `--tx` | `#17171B` | `#edeef3` | `#22231f` |
| `--dim` / `--tx2` | `#45454E` | `#a4a7b1` | `#55534a` |
| `--hint` | `#6B6B75` | `#898d9a` | `#6f6b5f` |
| `--acc` | `#3A36F2`（群青） | `#3B8CF8`（品牌蓝） | `#f7c948`（填充黄） |
| `--acc-tx` | `#2B27C4` | `#8AB4FF` | `#7a5b00` |
| `--acc-fg` | 未定义（回落 `--acc`） | 未定义（回落 `--acc`） | `#7a5b00`（米底文字/图标专用） |
| `--focus-ring` | 未定义（回落 `--acc`） | 未定义（回落 `--acc`） | `#22231f`（墨线焦点环） |
| `--soft` / `--sel` | `#ECEBFE` | `rgba(59,140,248,.16)` | `rgba(247,201,72,.40)` |
| `--ok` | `#1F8A4C` | `#4caf7d` | `#2e7d32` |
| `--warn` | `#B26B00` | `#f5b83d` | `#8a5a00` |
| `--bad` | `#C23A22` | `#F0708C` | `#a33d32` |

### 1.2 纸面层级、选中派生与状态色红线

- **深色主题系统控件**：`html[data-theme=dark]` 必须保持 `color-scheme: dark`，防止滚动条与表单控件回退为浅色。
- **触感主题对比度红线**：`--acc`（`#f7c948`）在米色底上仅用于填充背景；作为文字或图标前景色时**必须**使用 `var(--acc-fg, var(--acc))` 或 `--acc-tx`（`#7a5b00`）。
- **纸面层级阴影**（`brand.css`）：
  - `light`：`--fm-shadow-card: 0 4px 16px rgba(23,23,27,.06), 0 1px 2px rgba(23,23,27,.03)`，`--fm-shadow-page: 0 10px 30px rgba(23,23,27,.09), 0 1px 3px rgba(23,23,27,.04)`。
  - `dark`：`--fm-shadow-card: 0 4px 16px rgba(0,0,0,.35), 0 1px 2px rgba(0,0,0,.25)`，`--fm-shadow-page: 0 12px 32px rgba(0,0,0,.45)`。
  - `tactile`：`--fm-shadow-card: 2px 2px 0 var(--line2, var(--line))`，`--fm-shadow-page: 4px 4px 0 var(--line2, var(--line))`。
- **选中态与分隔派生令牌**：`--fm-pick`（`color-mix(in oklab, var(--acc) 8%, transparent)`，批选/浅悬停）、`--fm-selection`（18% 混合，选中/文本选区）、`--fm-divider`（7% `--fg` 内缩发丝分隔线）。`::selection` 与 `input, textarea` 的 `caret-color` 统一消费以上 token。
- **状态语义别名**：`--fm-c-action`（`--acc`）、`--fm-c-success`（`--ok`）、`--fm-c-warn`（`--warn`）、`--fm-c-danger`（`--bad`）。严禁一色多义；装饰一律用中性灰或 `--acc`。
- **画面控件主题规则**：创作工作台 C 稿的监看器播控条与提示条原生适配 `light / dark / tactile` 三主题，**不得硬编码纯黑底**；仅参考片库拉片影院与海报卡角标保留深色半透明浮层，以保障画质与字幕判读。
- **嵌入与第三方组件**：宿主通过 CSS 变量传入主题色（三套主题均须赋值），不在嵌入组件内写死颜色。

## 二、字体与字阶

### 2.1 字体栈与衬线边界

- **无衬线主力栈**：`"Geist Variable", -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`（Geist 随包发布，保证西文与数字一致）。
- **等宽字体**：`ui-monospace, Consolas, monospace`，仅用于代码、文件路径与快捷键键帽；数字对齐一律使用 `font-variant-numeric: tabular-nums`。
- **编辑衬线体栈**：`'思源宋体', 'Noto Serif CJK SC', 'Songti SC', var(--font-serif)`。适用范围限定为：
  1. 首页品牌主标题；
  2. 「我的创作」页头标题（强调词不伪斜体，使用 `font-style: normal` + `var(--acc-fg, var(--acc))`）；
  3. 工作流目录页头标题；
  4. 全屏设置分区主标题；
  5. 资源库顶栏页签与参考片库/特效库分区标题；
  6. 共享空态标题（`.fm-state-title`）。
  - 正文、列表项、按钮、输入内容、时间线与状态标签一律保持无衬线。

### 2.2 现行 6 档字阶（`src/styles/tokens.css`）

| Token | 字号 / 行高 / 字重 | 用途 |
|---|---|---|
| `--fm-text-page` | `25px / 32px / 550` | 页面级主标题（我的创作、工作流、库级页） |
| `--fm-text-view` | `15px / 22px / 600` | 面板、详情、弹窗标题 |
| `--fm-text-body` | `13px / 20px / 400` | 正文、项目/文件名称 |
| `--fm-text-sub` | `12px / 18px / 400` | 次要正文、列表值 |
| `--fm-text-meta` | `11px / 16px / 400` | 元数据、时间码、计数 |
| `--fm-text-mini` | `10.5px / 14px` | **全站字号下限**：铭牌、角标、刻度、键帽 |

- 严禁出现小于 `10.5px` 的字号。旧档 `--fm-text-label / card / heading / title / legacy-sub` 仅为存量兼容，新代码禁止使用。

## 三、圆角、间距、动效与焦点

- **圆角四档**（与 `src/index.css` `@theme inline` `--radius-sm/md/lg/xl` 对齐）：
  - `--fm-radius-mark: 4px`（标签、徽标、kbd 键帽）
  - `--fm-radius-ctl: 6px`（按钮、输入框、下拉、分段控件）
  - `--fm-radius-card: 10px`（卡片、缩略图、浮层菜单）
  - `--fm-radius-panel: 14px`（面板、对话框；`tactile` 主题覆盖为 `20px`）
  - `--fm-radius-pill: 999px`（仅用于真正的胶囊元素）
- **间距与骨架尺度**：基础步长 `4px`（`--fm-space-1` 至 `--fm-space-16`）；`--fm-control-sm/md/lg` 为 `32 / 36 / 40px`；`--fm-topbar: 56px`；`--fm-page-pad: 24px`（窄窗 `≤ 900px` 收至 `16px`）。
- **动效 token**（`src/styles/tokens.css`）：
  - 曲线：`--fm-ease: cubic-bezier(.23, 1, .32, 1)`、`--fm-ease-in: cubic-bezier(.4, 0, 1, 1)`、`--fm-motion-ease: var(--fm-ease)`
  - 时长：`--fm-motion-fast: 120ms`（焦点/按下反馈）、`--fm-dur-micro: 140ms`（悬停/选中）、`--fm-motion-medium: 200ms`（一般过渡）、`--fm-dur-panel: 220ms`（面板/抽屉）、`--fm-motion-slow: 300ms`（大范围强调）
  - 按压反馈：按钮与轻操作件使用 `.wf-press` 或 `scale(0.97)` 按压回弹；`tactile` 主题悬停保持零位移。所有动效必须尊重 `prefers-reduced-motion`（Tailwind v4 下 `translate` 与 `scale` 为独立属性，须分别复位为 `translate-y-0` / `scale-100`）。
- **焦点环与强制色**：全站（含 `src/shared/ui/` 组件）统一使用 `outline` 聚焦环（`2px solid var(--focus-ring, var(--acc))` + `focus-visible:outline-solid`），并保留 `@media (forced-colors: active)` 兜底。
- **隐藏操作钮防误触**：默认 `opacity: 0` 的行尾/卡片操作钮必须同步设置 `pointer-events: none`，仅在悬停、`:focus-visible`、`:has(:focus-visible)`、`aria-expanded="true"` 或触屏 `@media (hover: none)` 时恢复可点。

## 四、状态编码与共享控件（每类单一来源）

- **状态语义唯一来源**：`src/shared/lib/status.ts`（`done / running / waiting / failed / idle` 五键）+ `src/shared/icons/UiIcon.tsx` 的 `STATUS_ICON`（5 枚 `fillRule="evenodd"` 实心状态 SVG + `.ico-status` 光学微调）。
- **三重编码红线**：状态**严禁仅靠颜色表达**，必须为「状态图标 / 圆点 + 中文文字」并存；`running` 态旋转图标须自带 `prefers-reduced-motion` 降速。

| 控件类别 | 唯一实现 | 约束 |
|---|---|---|
| 基础原子控件 | `src/shared/ui/`（shadcn/ui） | 禁止手写裸 `<button>` / `<select>` / 自建通用弹层 |
| 单选下拉 | `src/shared/components/MenuSelect.tsx` | 替代原生 `<select>`（支持 `iconOnly` 排序按钮形态） |
| 弹窗 | `src/shared/ui/dialog.tsx` | 支持 Esc / 点遮罩关闭，关闭按钮具备读屏标签 |
| 提示与撤销 | `src/shared/lib/toast.ts` | 可撤销操作带 `action`（如会话置顶/归档 6 秒内一键撤销） |
| 播放控制 | `src/shared/components/MediaTransport.tsx` | 替代浏览器原生 `controls` |
| 时间格式 | `src/shared/lib/time.ts`（`formatClock`） | 不写 `00:30:00`；播控写 `0:03.4 / 0:30`，时长写「4 秒」，帧精度写「第 N 帧」 |
| 空 / 载 / 错态 | `EmptyState` / `LoadingState` / `ErrorState` | `EmptyState` 须提供可执行主动作（如「清空筛选」/「新建项目」）；读取失败独立呈现，不伪装成空库 |
| 快捷键 | `src/shared/navigation/shortcuts.ts`（`APP_SHORTCUTS`） | 设置页「快捷键」与全局 `?` 速查浮层唯一单源，全部带输入法（IME）合成守卫 |

复用基础控件不等于复用页面布局：参考片库、特效库、我的素材共用控件与顶部页签，但页面结构与数据模型严格独立（见 [知识库规范](knowledge-library-spec.md)）。

## 五、页面骨架（v0.2.0 现行形态）

1. **应用外壳与 Studio Dock**：左侧可折叠导航栏（展开 `232px` / 收缩 `56px` 轨，`Ctrl/Cmd+B`），「我的创作」显示项目计数徽标，最近创作悬停就地提供「进入对话」；底栏为 Studio Dock（`+ 新建创作` 主 CTA + `浅|深|纸` 一键三段主题切换胶囊 + `待发送 / ? / 设置` 紧凑行）；全局 `Ctrl/Cmd+K` 快速搜索带关键字高亮、跨组方向键循环与 IME 守卫。
2. **壳层内容页**：
   - **首页**：保留既有居中书法动画，底部新增紧凑「继续创作」最近三项目直达条（窄/矮屏自动让位）。
   - **我的创作**：默认 16:9 画廊卡片网格，支持「画廊 / 列表」双视图持久化切换、`MenuSelect` 排序与页头内联统计；无封面卡片采用四角取景框空态石板，悬停浮现「进入工作台 / 对话」双动作（无嵌套按钮）。
   - **工作流**：默认点阵画布卡片 / 列表双视图切换；编辑器使用 React Flow 画布并默认收起左侧节点栏，以 `+ 添加` 浮层胶囊展开构建抽屉。
   - **资源库三页**：共用顶部宋体页签与「待发送」入口，各自采用片单胶片条+深色拉片影院（参考片库）、分区 5 列 16:9 网格（特效库）、无边框自适应比例卡片流+文件行（我的素材）。
   - **全屏设置页**：白纸分组卡 + 编辑衬线分区主标题，保留 `tactile` 硬边描边与三主题切换。
3. **创作工作台 C 稿**：导航栏在左；中央列依次排布页头（项目名/版本/下载）、四角取景框监看器、三主题原生播控条、通栏时间线（五边形播放头与真实主序列片带）；右侧为对话 / 版本 / 记录栏（顶部 20px 滚动淡隐 + 雕塑感纸面输入席）；`960px` 及以下改为右侧抽屉。详见 [工作台 C 稿与真实轨道决策](../../../docs/decisions/2026-12-18-工作台C稿与真实轨道.md)。
4. **过渡页边界**：`RenderDelivery`（挂载 `public/replica/qc-preview-v2.html`）仅修复过渡问题，不新增功能。早期 `callour` / `dub-editor` / `sonora` 复刻页已下线，不再作为骨架形态。

## 六、视觉气质与禁止项

专业创作软件气质：画面突出、层级清楚、信息密度克制、操作反馈利落。
**禁止**：所有页面套同一张卡片 Dashboard 模板；无目的渐变、霓虹发光与炫技装饰；统计数字大卡；未接入能力伪装为可用；演示数据伪装成真实执行结果。
