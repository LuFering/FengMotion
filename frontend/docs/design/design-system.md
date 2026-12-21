# 统一设计系统（design-system）

> 基线：FengMotion v0.2.1（`feat/ui-v0.2.1`，基于 `cced2f3b` 界面基线，2026-12-20）。
> **本文件是现行硬约束，不是建议。** 以 `src/index.css`、`src/styles/tokens.css`、`src/styles/theme-v3.css`、`src/styles/brand.css` 为唯一代码真相源；新增或修改界面只允许使用此处定义的 token、字阶与共享控件。
> 参考产品只借结构、层级与交互逻辑，不搬用其品牌皮肤或无关功能。

## 〇、样式分层与加载顺序

入口 `src/index.css` 的加载顺序为唯一约束，禁止新建跨页「全局打磨层」或平行样式体系：

| 层 | 文件 | 职责与边界 |
|---|---|---|
| 样式引擎与暗色变体 | `src/index.css` | Tailwind v4 + `@custom-variant dark (&:is([data-theme="dark"] *, .dark *))` + `@theme inline`（语义颜色与 shadcn 映射）+ 禁用图片原生拖拽 |
| 历史底座 | `src/styles/paba/app-slim.css` | 旧底座，**只读**，不再新增规则 |
| 全局品牌与主题 | `src/styles/brand.css` | `light / dark / tactile` 三套全局色板、品牌锁定与全站隐藏滚动条（`scrollbar-width: none !important`） |
| 数值尺度 | `src/styles/tokens.css` | 间距、6 档字阶、4 档圆角、控件高度与基础动效时长/曲线 |
| 页面层统一令牌 | `src/styles/theme-v3.css` | 按 `html[data-theme]` 为 `.mya / .wfl / .fxlib / .fx-modal / .fx-wf / .fx-cmp / .rfc / .rf-page / #pane-flow` 定义一次，含切主题 `.theme-switching` 瞬切开关 |
| 共享组件样式 | `src/styles/fm-components.css`、`src/styles/fm-page.css` | 状态点/标签、共享空/载/错态、搜索框等基础承载 |
| 页面专用样式 | `src/features/<页>/styles/*` | 只调本页布局与作用域内覆盖，禁止越界覆盖其他页面 |

## 一、三套主题与颜色约束

- 页面文件**不得**重定义全局颜色变量或硬编码十六进制色值；新增颜色须写入 `brand.css` / `theme-v3.css` 并同步给三套主题赋值。
- 品牌主色独立于 shadcn 的 `--accent`（悬停底色），不覆盖其语义。

### 1.1 三主题核心取值

| 语义变量 | 暖纸浅色 `light`（默认启动基线） | 深色中性面 `dark` | Warm Folio 触感纸本 `tactile` |
|---|---|---|---|
| `--bg` | `#F3F2EE` | `#0a0b0e` | `#EFE8D8` |
| `--surf` / `--panel` | `#FFFFFF` | `#16171d` | `#FAF6EC` |
| `--hole` / `--panel2` | `#F7F6F3` | `#101116` | `#E6DFCE` |
| `--line` | `#E7E5DF` | `rgba(255,255,255,.07)` | `rgba(31,30,26,.13)` |
| `--line2` | `#D7D5CE` | `#34353f` | `rgba(31,30,26,.24)` |
| `--fg` / `--tx` | `#17171B` | `#edeef3` | `#1F1E1A` |
| `--dim` / `--tx2` | `#45454E` | `#a4a7b1` | `#57544A` |
| `--hint` | `#6B6B75` | `#898d9a` | `#757063` |
| `--acc` | `#3A36F2`（群青） | `#3B8CF8`（品牌蓝） | `#2F5D46`（影棚森林绿） |
| `--acc-tx` | `#2B27C4` | `#8AB4FF` | `#254B38` |
| `--acc-fg` | 未定义（回落 `--acc`） | 未定义（回落 `--acc`） | `#2F5D46`（暖麻底 7.8:1 高对比） |
| `--focus-ring` | 未定义（回落 `--acc`） | 未定义（回落 `--acc`） | `#2F5D46` |
| `--soft` / `--sel` | `#ECEBFE` | `rgba(59,140,248,.16)` | `rgba(47,93,70,.12)` |
| `--ok` | `#1F8A4C` | `#4caf7d` | `#2B7A4B` |
| `--warn` | `#B26B00` | `#f5b83d` | `#B85A1A` |
| `--bad` | `#C23A22` | `#F0708C` | `#B63A2E` |
| `--fm-shadow-card` | `0 1px 3px rgba(23,23,27,.05), 0 6px 20px rgba(23,23,27,.04)` | `0 1px 3px rgba(0,0,0,.28), 0 8px 24px rgba(0,0,0,.22)` | `0 1px 3px rgba(31,30,26,.06), 0 6px 20px rgba(31,30,26,.05)` |
| `--fm-shadow-float` | `0 12px 30px rgba(23,23,27,.10), 0 0 0 1px rgba(23,23,27,.06)` | `0 12px 34px rgba(0,0,0,.42), 0 0 0 1px rgba(255,255,255,.07)` | `0 12px 32px rgba(31,30,26,.12), 0 0 0 1px rgba(31,30,26,.10)` |
| `--fm-divider` | `rgba(23,23,27,.07)` | `rgba(255,255,255,.06)` | `rgba(31,30,26,.10)` |

### 1.2 对比度与画面控件规则

- **深色主题系统控件**：`html[data-theme=dark]` 必须保持 `color-scheme: dark`，防止滚动条与表单控件回退为浅色。
- **触感主题 Warm Folio 工艺约束**：参照 MuseDesk 暖麻纸本美学，禁止粗黑漫画硬阴影（如 `2px/4px/6px 0 #22231f`）与低对比荧光黄；前景强调色统一走 `var(--acc-fg, var(--acc))`（`#2F5D46`，暖麻底对比度 `7.8:1`），卡片/浮层使用柔纸微投影 `--fm-shadow-card` / `--fm-shadow-float` 与细发丝线 `--fm-divider`。
- **状态语义别名**：`--fm-c-action`（`--acc`）、`--fm-c-success`（`--ok`）、`--fm-c-warn`（`--warn`）、`--fm-c-danger`（`--bad`）。严禁一色多义；装饰一律用中性灰或 `--acc`。
- **画面控件主题规则**：创作工作台监看器与播控条采用统一深色表面（圆角黑底画面区 + 深色播控条），参考片库拉片影院与海报卡角标同样保留深色浮层，以保障画质与字幕判读。
- **嵌入与第三方组件**：宿主通过 CSS 变量传入主题色（三套主题均须赋值），不在嵌入组件内写死颜色。

## 二、字体与字阶

### 2.1 字体栈与衬线边界

- **无衬线主力栈**：`"Geist Variable", -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`（Geist 随包发布，保证西文与数字一致）。
- **等宽字体**：`ui-monospace, Consolas, monospace`，仅用于代码、文件路径与快捷键键帽；数字对齐一律使用 `font-variant-numeric: tabular-nums`。
- **衬线字体**：`'思源宋体', 'Noto Serif CJK SC', 'Songti SC', var(--font-serif)`，用于首页品牌主标题、资源库顶栏页签及参考片库/特效库分区标题；「我的创作」、工作流目录、设置页、正文、按钮与时间线保持无衬线。

### 2.2 现行 6 档字阶（`src/styles/tokens.css`）

| Token | 字号 / 行高 / 字重 | 用途 |
|---|---|---|
| `--fm-text-page` | `25px / 32px / 550` | 页面级主标题 |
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
- **动效**：曲线 `--fm-ease: cubic-bezier(.23, 1, .32, 1)`、`--fm-ease-in: cubic-bezier(.4, 0, 1, 1)`；时长 `--fm-dur-micro: 140ms`、`--fm-dur-panel: 220ms`。尊重 `prefers-reduced-motion`。
- **焦点环**：`2px solid var(--focus-ring, var(--acc))`，偏移 `2px`，只在 `:focus-visible` 显示。

## 四、状态编码与共享控件（每类单一来源）

- **状态语义唯一来源**：`src/shared/lib/status.ts`（`done / running / waiting / failed / idle` 五键）+ `.fm-dot[data-s]` / `.fm-tag[data-s]`；状态**严禁仅靠颜色表达**，圆点/色块旁必须带中文文字。

| 控件类别 | 唯一实现 | 约束 |
|---|---|---|
| 图标系统 | `src/shared/icons/{UiIcon,studioGlyphs,NavGlyph}.tsx` + `src/styles/icons.css` | 「影棚圆角几何（Cinema Squircle）」单一入口：`@hugeicons/core-free-icons` 底座 + 19 枚自绘影棚/AI/状态图标；五档尺寸（`xs 12 / sm 14 / md 16 / lg 18 / xl 24`）配逆向光学线宽（`1.95 → 1.5`，激活态 `+0.25` + `--fm-ico-tint` 柔和内填）；严格单根 `<svg>`，禁止业务文件直引图标包或手写 UI `<svg>` |
| 基础原子控件 | `src/shared/ui/`（shadcn/ui） | 禁止手写裸 `<button>` / `<select>` / 自建通用弹层 |
| 单选下拉 | `src/shared/components/MenuSelect.tsx` | 替代原生 `<select>`（支持 `iconOnly` 排序按钮形态） |
| 弹窗 | `src/shared/ui/dialog.tsx` | 支持 Esc / 点遮罩关闭，关闭按钮具备读屏标签 |
| 提示与撤销 | `src/shared/lib/toast.ts` | 可撤销操作带 `action` |
| 播放控制 | `src/shared/components/MediaTransport.tsx` | 替代浏览器原生 `controls` |
| 时间格式 | `src/shared/lib/time.ts`（`formatClock`） | 不写 `00:30:00`；播控写 `0:03.4 / 0:30`，时长写「4 秒」，帧精度写「第 N 帧」 |
| 空 / 载 / 错态 | `EmptyState` / `LoadingState` / `ErrorState` | 读取失败独立呈现，不伪装成空库 |

复用基础控件不等于复用页面布局：参考片库、特效库、我的素材共用控件与顶部页签，但页面结构与数据模型严格独立（见 [知识库规范](knowledge-library-spec.md)）。

## 五、页面骨架（v0.2.0 `cced2f3b` 基线）

1. **应用外壳**：左侧可折叠导航栏（展开 `232px` / 收缩 `56px` 轨），顶部 `Ctrl K` 快速搜索，中部列出最近创作（真实封面缺失时回退图标），底部保持简洁的「待发送 + 设置 + 头像」结构。
2. **壳层内容页**：
   - **首页**：居中书法动画与主输入区，保持纯净构图。
   - **我的创作**：单画布项目目录，桌面端标题、筛选菜单、搜索、排序、刷新、视图切换和新建同排，目录宽度不超过 740 px 时工具移到第二行。筛选菜单显示全部项目、暂无版本、已有版本的数量。按 `/` 选中搜索框，`↓` 聚焦首项，`Esc` 先清除关键词，再退出搜索。画廊使用 16∶9 封面，列表保留缩略图与项目状态。显示项目封面，加载失败后尝试工程海报，无可用画面时用带场记板的片夹，沿用侧栏项目色。片夹上的品牌标记仅作装饰。单击或按回车进入工作台。
   - **工作流**：横向状态行目录（`.wf-rows` / `.wf-row`）；编辑器使用 React Flow 画布，默认收起左栏并以 `+ 添加` 浮层胶囊展开浮动构建抽屉。
   - **资源库三页**：共用顶部宋体页签与「待发送」入口，参考片库与特效库保持 v0.2 实现；三页各自采用片单胶片条+深色拉片影院（参考片库）、分区 5 列 16:9 网格（特效库）、无边框自适应比例卡片流+文件行（我的素材）。
   - **全屏设置页**：全屏分区布局，覆盖外观（三主题）、引擎与快捷键设置。
3. **创作工作台 C 稿（唯一主创作面）**：宽屏左侧默认显示最近项目，保留手动折叠偏好。中央依次排布页头（项目名/版本/下载）、深色圆角画面区（含来源切换）与播控条、随主题变化的通栏时间线（轨头与真实主序列片带对齐，没有可靠结构时显示整片）；右侧为可收起的对话 / 版本 / 记录栏（已移除独立对话页与「打开完整对话」入口）；`960px` 及以下改为右侧抽屉。已核对主序列的多镜头成片允许切换分镜，保留时间轴缩放与选区。分镜与悬停预览保留完整构图，时间线片带可等比裁切。新项目可预览 16∶9、9∶16、1∶1 三种构图。标尺上实心时间码表示播放头，描边标记可返回对话。详见 [工作台 C 稿与真实轨道决策](../../../docs/decisions/2026-12-18-工作台C稿与真实轨道.md)。
4. **过渡页边界**：`RenderDelivery`（挂载 `public/replica/qc-preview-v2.html`）仅修复过渡问题，不新增功能。早期 `callour` / `dub-editor` / `sonora` 复刻页已下线，不再作为骨架形态。

## 六、视觉气质与禁止项

专业创作软件气质：画面突出、层级清楚、信息密度克制、操作反馈利落。
**禁止**：所有页面套同一张卡片 Dashboard 模板；无目的渐变、霓虹发光与炫技装饰；统计数字大卡；未接入能力伪装为可用；演示数据伪装成真实执行结果。
