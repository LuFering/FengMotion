# 契约 · 特效库界面与现有后端

2026-11-23。本轮界面实施契约，配合 [library.md §2](library.md)。**本轮不新增后端接口或字段**；末尾列出需要后端补的数据，另开契约实施。后端前缀 `/api`。

## 1. 读取

2026-12-27　从同一批 `GET /fx-techniques` 分页响应提取技法、收藏和最近使用。旧收藏仅对尚未收藏的条目发起写入，按服务端确认结果合并成功项。失败项留待下次迁移，迁移期间可以浏览目录。

| 端点 | 界面用途 | 约束 |
|---|---|---|
| `GET /fx-techniques?limit=&cursor=` | 读取全部技法，前端做搜索、筛选、排序 | 循环取完；读取中与读取失败是两个状态，失败不显示成「没有技法」 |
| `GET /fx-techniques/facets` | 全量计数（当前界面用本地计数，口径相同） | 不受当前筛选影响 |
| `GET /fx-techniques/{id}` | 详情 | 列表项字段可能较少，详情以此为准 |
| `PATCH /fx-techniques/{id}/state` | 收藏、最近浏览 | 失败保留原状态并提示；不写进参考片偏好 |
| `GET /fx-techniques/semantic?...`（已有） | 语义检索排序 | 不可用时界面明确写「按关键词字面匹配」 |
| 静态 `fx-original-posters/manifest.json` | 原始场景封面 | 前端资源，不是后端字段；缺失时不阻塞列表 |

## 2. 字段 → 界面位置

| 字段 | 卡片 | 详情 |
|---|---|---|
| `name` | 名称（原样，不翻译） | 标题 |
| `nameEn` | 不显示 | 标题旁副名，有值才显示 |
| `category` | 首行中文分类（`FX_CATEGORIES`） | 技术细节「分类」 |
| `categoryLabel` | 首行「· 来源分类」，仅在与中文分类不同时 | 技术细节「来源分类」，同上 |
| `intent` | 第三行，一行省略；空则不显示 | 标题下说明 |
| `previewImageUrl` → 原始场景封面 | 画面，二者择一，前者优先 | 预览区，同一张图 |
| `previewVideoUrl` | 悬停/聚焦时静音播放 | 播放按钮 |
| `execType` / `execLabel` | 全部相同则不显示，否则首行附注 | 详情右栏标题下方、原名旁的标签，带「来源库声明」提示 |
| `executionStatus` | 不显示 | 非 `available` 时保留「尚未接入执行适配器，不能一键运行」 |
| `sourceProject` / `sourceUrl` / `version` / 许可 | 不显示 | 技术细节 |
| `userState.favorited` | 星标 | 收藏按钮 |

## 3. 显示规则

- **筛选组显隐**：源库能力、实现方式、输入素材、复杂度、预览类型这几组，只在当前全部技法里出现至少两种取值时显示；当前已选的值无论如何保留可见，方便取消。
- **分类选项**：只列出计数大于 0 的分类与当前选中的分类。
- **范围页签**：「精选」为 0 且未选中时隐藏；「收藏」「最近使用」即使为 0 也保留（它们有专门的空态引导）。
- **不得**因 `execType=runnable` 显示「可执行」；不得给缺失的说明、许可补默认文案。

## 4. 前端依赖的类名

`.fxlib` `.fx-panel` `.lib-tools` `.lib-filters` `.lib-actions` `.fx-pop` `.fx-chip` `.fx-grid` `.fxc` `.fxc-media` `.fxc-hit` `.fxc-body` `.fxc-title` `.fxc-intent` `.fxc-add` `.fxc-fav` `.fx-modal` `.fx-preview`。拖入待发送沿用 `setAssetDragData`，待发送读取不受影响。

## 5. 需要后端补的数据（本轮不做）

| 需求 | 现状 | 建议 |
|---|---|---|
| 中文分类展示名 | `categoryLabel` 存的是来源目录名（`ThemeAnimations`、`ui-entrance`、`camera`） | 拆成 `categoryLabel`（中文，按 `category`）与 `sourceCategory`（来源原名） |
| 中文显示名 | `name` 是来源文件名（`basic-3d-scene`、`DataPieChart`） | 新增可空 `displayName`，导入时可人工或模型补，界面优先显示，原名放副名 |
| 预览图 | 51/379 有 `previewImageUrl`，其余靠前端封面清单 | 封面生成后由后端写入 `previewImageUrl`，前端不再读清单 |
| 用途说明 | 175/379 有 `intent` | 导入时补齐或标记「来源未提供」 |
| 分类重划 | 293/379 在 `compositing` | 按效果用途细分，或开放二级分类筛选 |

## 6. 第二轮补充（2026-11-23 下午）

仍不新增后端接口或字段。

- **工具条**：分类、来源、排序三个下拉同款（共享 `DropdownMenu`，单选）。分类从筛选浮层移出；「筛选」按钮仅当 §3 中至少一组可显示或已有选中值时出现。
- **分组**：排序为「按分类」且分类为「全部」时按 `FX_CATEGORIES` 顺序分段，段内保持服务端顺序；每段标题 = 中文分类 + 数量；空段不出现。其它排序或已限定分类时不分组。
- **详情上一条 / 下一条**：顺序 = 当前墙的可见顺序（含搜索、筛选、排序、分组）；←/→ 键同效（焦点在输入框内时不响应）；切换时记入最近浏览，与点卡片打开一致。打开的技法不在当前可见列表中时（例如从「同类技法」跳入），不显示计数与切换。
- **详情加入待发送**：与卡片上的按钮同一函数、同一去重规则；已在待发送时按钮显示「已在待发送」并禁用。
- **链接显示**：GitHub 地址显示为 `github.com/<owner>/<repo>`，完整地址放在 `title` 与 `href`，不改写数据。

## 7. 第三轮补充（2026-11-23 下午）

仍不新增后端接口或字段。

- **用于工作流的目标**：只来自 `GET /projects`（前端 `useProjects`，由 App 传入），不得读演示常量 `PROJECTS`。为空时不显示假项目，给出引导文案。写入仍是本地意向清单 `fm-fx-usage-outbox-v1`，字段不变 `{techniqueId, techniqueName, projectId, projectName, at}`。
- **弹窗**：详情、用于工作流、导入来源都走共享 `Dialog`；遮罩轻压暗、不模糊背后页面。
- **读取中**：骨架卡与真实卡同尺寸；读取失败仍是独立状态，不显示成空库。

## 8. 第四轮补充（2026-11-24）

仍不新增后端接口或字段；以下均为前端规则。

- **分段顺序**：`WALL_ORDER`（运镜、转场、粒子、文字动画、…、合成），只影响墙面分段，分类下拉仍按 `FX_CATEGORIES`。
- **小组**：转场 / 粒子按 `name` 查 `SUBGROUPS`，前端按名称归类、界面注明；未登记条目进「其他」。后端补对应字段后以后端为准。
- **合成横排**：分组键 = `sourceProject` + `categoryLabel`（子类为空时用来源名），标题显示来源原名、不翻译；组按条数降序。`q` 非空时不分组。
- **墙面顺序**：详情上一条 / 下一条 = 段内布局展开后的顺序（`wallOrder`），与屏幕上一致。
- **对比台**：只读，2~4 条；不写任何后端状态，也不改多选的确认语义（确认仍是加入待发送）。
- **选择特效（多选）**：页头「选择特效」进入后原位变成「退出选择」，其余按钮不移位；卡片右上角只剩选中框（收藏星标隐藏），已在待发送的卡左下角标「已在待发送」，确认时去重。单击切换、Shift+单击按墙面顺序连选、Ctrl/⌘+A 全选；「全选当前 N 个」只取墙上可见的卡（`wallOrder`，「全部」概览每类只露的前几张），全部选上后变「取消全选」，已选数旁有「清空」。有选中时未选卡降饱和压暗、悬停恢复；选中只用 2px 强调色内描边，不整块染色。底栏常驻时内容区底部留 96px。确认按钮是底栏唯一实心按钮，确认后提示「已加入待发送 N 个特效」可撤销。`usePickMode.confirm` 不得在 `setSelected` 更新函数里执行回调（StrictMode 会跑两遍）。
- **已加入**：卡片右上角加入按钮在已加入时是「✓ 已加入」胶囊，不能只放一个勾（和选中框长得一样）。
- **仍待后端**（同 §5）：`displayName`（中文短名目前是前端对照表）、合成分类重划、封面写回 `previewImageUrl`。

## 9. GitHub 导入（2026-11-24，已实现）

`POST /api/fx-techniques/github/import`，请求 `{ owner, repo, commit, files: [{ path, code, kind? }] }`，响应 `{ imported, ids }`。

- **校验**：`owner` / `repo` 按 GitHub 命名规则，`commit` 为 40 位小写 sha；`files` 1~60 条；`path` 为相对路径，不含 `..` / `\\`、不以 `/` 开头、≤ 500 字符；`code` 非空且 ≤ 300 KB。不合规返回 400。
- **文件类型**（与对话框识别规则一一对应，大小写敏感）：`*.tsx`（排除 `index.tsx`、`*.test/spec/stories.tsx` 与 `node_modules` / `test(s)` / `dist` / `build` 目录，排除只在前端做）、`SKILL.md`、`style.json`；其他文件 400。
- **`kind`**（可选）：`component` / `shot` / `style`；为空时 TSX → `component`，SKILL.md 与 style.json → `style`；其他取值 400。对话框每条有「导入为」下拉，默认值与后端一致。
- **名称与说明**：SKILL.md 读 front matter `name` / `description`（无 front matter 时名称 = 目录名、说明留空）；style.json 读 `cn` → `name` → 目录名，说明 `line_cn` → `line`，分类 `category_cn` → `category` → 上级目录名；TSX 名称 = 文件名、分类 = 所在目录名。只取文件里真有的字段，不从正文编写。
- **对话框流程（2026-11-25 打磨）**：识别后新增条目默认勾选（最多 60），更新条目不默认勾选，可能重复的不可选；列表按新增 → 更新 → 可能重复排序。整行可点切换；识别结果头显示分支名（不显示 commit），导入时用识别那一刻的仓库与 commit，识别后改了地址须重新识别才能导入。导入中显示读取进度与保存状态，期间不可关闭；完成走全局轻提示 `toast()`。GitHub 404 / 403·429 / 5xx 换成可操作的中文说明。
- **ID 与来源**：`id = github:sha256(<owner/repo 小写>\n<path>)`，重复导入按 ID 更新；`sourceUrl` 指向 `blob/<commit>/<path>`。只保存文件，不执行仓库代码。
- **识别阶段**：对话框读 GitHub 公开接口拿文件树，SKILL.md / style.json 识别时就读内容（最多 200 个，超出的只显示目录名）。前端 front matter 只解析单行 `key: value`，与后端解析器的差异未逐项核对（推断）。

### 9.1 第九轮 N-FE-C：识别与导入改由后端访问 GitHub（源码已改）

- **`POST /api/fx-techniques/github/scan`**：请求 `{ owner, repo, ref?, subPath? }`。后端按 commit 下载一次仓库 zip 到本机缓存（数据目录 `fx-github-sources/`），列出可识别文件。响应 `{ owner, repo, commit, ref, files: [{ id, path, fileType, role, roleNote, name, description, category, tooLarge }] }`：
  - `fileType`：`tsx` / `skill` / `style`；
  - `role`：`component` / `demo` / `entry`。演示目录（demo、examples、stories、playground 等）与 `*Demo/Example/Showcase.tsx` 判为 `demo`，注册合成的入口（如 `Root.tsx`）判为 `entry`；`roleNote` 是白话说明。对话框默认只勾选 `component`；
  - 可识别文件 0 个返回 422「没有找到可识别的文件」；超过 2000 个返回 422 并提示粘贴子目录 `/tree/` 链接；单文件超过 300 KB 标 `tooLarge`，不能导入。
  - 浏览器不再直连 api.github.com，限流、找不到、网络错误都由后端返回中文原因。
- **`POST /api/fx-techniques/github/import`**：`files[].code` 改为可选，为空时从同一 commit 的扫描缓存读。TSX 导入时用 esbuild 把组件和它引用的同仓库文件合成单文件（只做语法转换与拼接，不执行仓库代码；依赖最多 40 个、读入 ≤ 800 KB、产物 ≤ 300 KB），另生成一份带示例 props 的预览包装用来出静帧。响应新增 `bundled`（合成成单文件的 TSX 条数）。
- **`previewNote`**（条目字段，列表与详情都返回）：预览静帧没出成的白话原因（如「引用的同仓库文件太多（52 个，上限 40）」），成功时为 `null`。卡片与详情如实显示这条原因，不再只写「暂无预览」。
- **实现方式**：GitHub 导入条目按源码类型如实标注（`.tsx` 为 Remotion 源码），不再一律「AI 生成」。

## 10. 预览视频与导入静帧（2026-11-25，源码已改）

前缀 `/api/fx-techniques/previews`。状态类接口一律 `Cache-Control: no-store`；视频与静帧的文件名含指纹，按 `private, max-age=365 天, immutable` 缓存。

| 接口 | 说明 |
|---|---|
| `GET /previews` | 状态快照 `Snapshot` |
| `POST /previews/request` | 请求 `{ project, path }`：排到队列最前（悬停 / 详情页单条）；已有当前版本时不动。响应 `Item`，无状态时响应体为空。缺请求体返回 400 `validation_error` |
| `POST /previews/batch` | 请求 `{ items?: [{ project, path }] }`；为空 = 全部未生成或待更新的（失败过的也重试）。`items` 非空但无一有效时返回 400 `validation_error`。响应 `Batch` |
| `POST /previews/batch/pause` / `resume` / `cancel` | 响应 `Batch` |
| `DELETE /previews/cache` | 清除全部已渲染视频，响应 `{ removed }`；只在用户点按钮时调用 |
| `GET /previews/files/{name}` | `video/mp4`，`name` 形如 `<20 位 hex>-<12 位 hex>.mp4`；不存在返回 404 `not_found` |
| `GET /previews/stills/{name}` | `image/jpeg`，`name` 形如 `<20 位 hex>-<12 位 hex>.jpg`；不存在返回 404 `not_found` |

- **`Snapshot`**：`available`、`unavailableReason`（读场景清单失败时的原因）、`worker`（渲染进程状态）、`batch`、`current`（正在渲染的 `Item`，没有时为 `null`）、`queued`、`total`（可渲染场景数）、`cachedCount`、`cachedBytes`、`items`。
- **`Batch`**：`active`、`paused`、`total`、`done`、`failed`、`remaining`。
- **`Item`**：`project`、`path`（与条目 `sourceProject` / `sourcePath` 一致）、`state`、`file`、`percent`（仅 `rendering`）、`position`（`queued` 时为排位，`rendering` 时为 0）、`error`（仅 `failed`）。
- **`state`**：`rendering` / `queued` / `ready`（已有当前指纹的视频）/ `failed` / `stale`（有旧视频，但指纹已不匹配）。没生成过、也不在队列里的场景**不出现在 `items` 里**，前端按「未生成」处理。插队队列最多 8 条，超出时丢弃最早插入的那条。
- **导入静帧**：`github/import` 导入的 TSX 只出静帧、不出视频。导入响应先返回，静帧由后台单线程生成（任务队列上限 8，队列满时只记日志）；生成成功后，把条目的 `previewImageUrl` 写成 `/fx-techniques/previews/stills/<文件名>`，前端按 API base 解析。依赖不全的条目（引用了同仓库的其他文件，或本机没有的包）直接跳过并记日志，卡片保持「暂无预览」。§8 中「封面写回 `previewImageUrl`」一项，目前只覆盖导入的 TSX。

## 11. 界面信息层级（2026-11-25，源码已改）

仍不新增后端接口或字段；以下均为前端规则。本节取代 §6「工具条」、§6「分组」中「全部」视图的分段方式，以及 §8「小组……界面注明」中「界面注明」一项。

- **一层主分类**：类型页签（全部 / 组件特效 / 镜头 / 创作风格）在标题行，是唯一的主分类入口。分区导航只在选定某一类型后出现，列该类型下的细分类，只跳转、不筛选。
- **「全部」视图**：排序为「按分类」且分类为「全部」时按类型分三段（`groupByKind`），段标题 = 类型名 + 数量，右侧「查看全部 <类型>」切到该类型页签。范围为「全部」且没有任何筛选时，每段只露前 `KIND_PREVIEW`（10）张；有搜索词或筛选时整段显示。段内顺序与该类型页签下的墙面一致（组件特效按 `WALL_ORDER`，镜头 / 风格按细分类条数）。「全部」视图不显示分区导航。
- **工具条**：只剩范围（全部 / 收藏 / 最近使用）、搜索、「筛选」、排序。分类与来源移进筛选浮层，做成带数量的单选标签组；只有能分出不同结果（至少两种取值）或已有选中值时才显示该组。已生效的分类 / 来源与其他条件一样，在工具条上显示成可移除的小标签；「筛选」按钮上的数字计入分类与来源。
- **段标题**：只写「名称 + 数量」，不再写「小组按名称归类」「按来源子类分组 · N 组」这类说明。小组的归类规则不变（仍是前端按 `name` 归类）。
- **卡片文字**：第一行是标题（中文短名，没有则用原名的可读形式）。第二行只放一样东西：有中文短名时写原名，否则写短用途 `shortIntent(intent)`（取第一个分句，最多 14 字，超出截断），完整描述放在 `title` 与详情里。来源没给用途时第二行不出现。
- **卡片角标**：可播卡不再显示「动态预览」；只有播不了的卡显示「仅封面」。封面上不再叠任何说明物：运镜三帧条、转场 A·B 已随横划拖进度一并删除（2026-11-25），悬停直接播放。
- **卡片文字层**：封面铺满整张卡；标题与副行放在左下角磨砂铭牌（宽度随文字，最宽到卡片两侧各留 8px），不再用覆盖下半张封面的黑色渐变；视频播放时铭牌保留。
- **预览交互**：所有卡片同一种——悬停（或键盘聚焦）即从头循环播放，离开即停。转场卡的横划拖进度已删除（取代打磨方案第四轮 §2 中的「鼠标横划拖进度」）。
- **排队 / 渲染提示**：卡片上是左上角胶囊（`FxRenderStatus compact`），不压在底部标题区；详情弹窗与对比台仍用说明块加横条。
- **页头**：后台渲染入口是文字按钮「生成预览」，批量进行中直接显示「生成中 N%」或「已暂停 N%」。


## 11. 内置 kit v2 参数组件（2026-11-27 Q轮）

- 运行时 `kit/v2/library/catalog.json` 为单一清单，后端启动按稳定ID `kit-v2-*` 导入6项，`sourceKind=kit`、`sourceProject=fengmotion-kit-v2`、`kind=component`、`demo=false`、`execType=composable`。它们由AI组合参数，不代表点击即可自动完成成片；`executionStatus` 不凭目录声称可一键执行。
- 参数预览复用原有 `/fx-techniques/previews` 队列/文件接口；前端 `originalSceneLoader` 识别同一清单，播放离线视频。预览显示示例内容标识，不能冒充当前项目成果。缓存指纹覆盖组件、预览入口、字体与清单。
- 选择继续通过「加入待发送」/已有挑选器，携带 `kind=technique` 引用；资源上下文提供真实导出名、import、参数和限制，不直接复制预览示例到用户片子。
- 启动刷新不覆盖收藏与最近浏览；SQLite upsert不使用会触发外键级联删除的REPLACE。

### 2026-12-23 · 对比台播放边界

静态封面不显示同步播放状态。动态预览失败时保留可用封面并允许重试，页面隐藏时暂停。宽窗三项并排，二项或四项使用双列；窄窗随可用宽度调整。按 Esc 先关闭对比台并还原焦点，保留原多选项。


### 2026-12-27 · 资源库共用工具栏

本节更新 §8 的选择操作及 §11 的类型入口与工具条。没有新增接口、字段或执行能力。

- 类型位于搜索框左侧，选项按搜索结果计数。只有一种类型且未指定类型时省去菜单。范围按钮位于搜索框右侧，「精选」沿用 §3。分类、来源与技术条件通过「筛选」弹层即时生效，Esc 关闭弹层并归还焦点。
- 搜索与筛选分别清除。检索降级时保留字面匹配说明。Enter 或 ↓ 只将焦点移入第一张卡片。
- 「对比」进入选择模式。全选或取消当前全选仅处理可见卡片，包括分区截断后的范围。其他结果中已选的技法保留在清单中，另计数量。对比与加入待发送均作用于整份清单，对比数量仍限 2–4 项。
