# 项目进度

最后核对：**2026-11-25** · 源码版本：**0.1.3**。

本页是跨前端、后端与桌面端的进度入口。记录本地开发与验收事实；未提交的工作区改动、已安装的桌面资源、GitHub 发布包是三个不同状态。路线图见 [ROADMAP.md](ROADMAP.md)，架构细节见 [后端架构](backend/ARCHITECTURE.md) 与 [前端架构](frontend/ARCHITECTURE.md)。

## 当前状态

### 2026-11-25 · 特效库「导入来源」全过程打磨

- **问题（模拟 GitHub 与导入接口，逐步截图查验）**：导入完成提示为空（直接派发字符串，`AppShell` 要 `{ id, text }`）；只有小勾选框能点，整行有手型却没反应；注释说「新增默认全选」实际清空；摘要把 40 位 commit 当分支名显示；导入时重新解析输入框，识别后改地址会拿新仓库配旧 commit；每行三四个标签、「导入为」不靠右；未选行压到 55% 像禁用；识别前底栏挂着灰掉的「导入」；导入中按钮无变化；失败只显示「HTTP 404」。
- **改动**：`CapabilityImportDialog` 记录识别时的 `scannedRef` 与分支名，地址变动即标记过期并禁用导入；新增默认勾选（≤60）、列表按动作排序、整行切换；导入时逐个读取的进度与保存状态写在底栏，改走 `toast()`；GitHub 404 / 403·429 / 5xx 换成中文说明；识别中骨架沿用结果行版式；识别前改为三种文件的对照表。`fx-import.css` 删除旧的 `.fxi-note` / `.fxi-btn` / `.fxi-chip` / `.fxi-rules` 等无引用规则，补结果头、行、骨架、底栏状态样式。契约 §9 同步。
- **验证**：Playwright（路由拦截模拟 GitHub API、raw 文件与导入接口）深色 / 浅色、失败态、960×600 窄窗截图已查验；实测识别后 8/8 默认选中、整行点击切换、取消全选、改地址后导入禁用并提示、导入完成提示文字正确，无脚本错误；`npx tsc -b`、`npm run lint`、`npm run build`、`node --test`（197/197）已通过。
- **边界**：未连真实 GitHub 仓库导入（用模拟数据）；后端接口未改。另记：本轮发现 Vite 开发服务未感知 shell 追加写入的 CSS，`touch` 后才热更新——属本机开发环境现象，与代码无关。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效卡遗留元素清理

- **问题**：用户反馈卡片悬停时闪过 A、B 两个元素。排查为转场卡 `.fxc-ab`（A·B 标签）与运镜卡 `.fxc-strip`（三帧胶片条），两者是横划拖进度时代的说明物，拖进度删除后只在「悬停后、视频开播前」一瞬间出现。
- **改动**：`FxContent` 删除两处渲染；删除 `useFilmstrips` hook、生成脚本 `frontend/scripts/fx-generate-filmstrips.mjs` 与 `public/fx-original-posters/filmstrip/`（31 个文件，约 244KB）。全量扫描特效库样式里组件已不再引用的类：删除 9 个样式文件中约 120 条死规则（旧抽屉 `.fx-drawer-*` / `.fx-sect` / `.fx-kv` / `.fx-param*`、旧排序下拉 `.fx-sort*`、旧计数 `.fx-meta-count`、旧工作流弹窗 `.fx-dialog*` / `.fx-proj*`、旧进度环 `.fx-iconbtn` / `.fx-render-trigger-ring`、加载扫光 `.fxc-media-loading`、`.fx-group-note` / `.fx-meta-sep` / `.fx-empty` / `.fxc-catlabel` / `.fxc-motion` 等）及其孤立注释；契约「卡片角标」一条同步。
- **验证**：页面 `.fxc-ab` / `.fxc-strip` 节点数为 0；无头浏览器深色 / 浅色 / 触感三主题墙面、转场卡与运镜卡悬停、详情弹窗截图已查验，样式无缺失，无脚本与控制台错误；`npx tsc -b`、`npm run lint`、`npm run build`、`node --test`（197/197）已通过。
- **边界**：死类扫描只看静态类名字面量（已确认无动态拼接 `fx-${…}`）；参考片库 / 素材库样式不在扫描范围。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效库「选择特效」全过程打磨

- **问题（无头浏览器逐步截图查验）**：确认后提示显示「已在待发送中」（`usePickMode.confirm` 把回调放在 `setSelected` 更新函数里，StrictMode 跑两遍）；确认按钮被 `.fxlib :where(button)` 复位成纯文字；选中框压在收藏星标上；「全选当前 379」把概览里看不到的条目也选上；底栏盖住最后一行；进入多选后页头按钮消失、右侧左移；选中染色把亮封面洗浅；浅色主题选中 / 焦点描边被高权重规则盖掉；退出后「已加入」的勾与选中框难区分。
- **改动**：`usePickMode` 新增 `clear` / `selectRange`，`confirm` 改为事件里直接回调；`PickBar` 新增可选 `allSelected` / `onClear` / `hint` / `allLabel` / `confirmLabel`（参考片库不传，行为不变）；特效库全选按墙面可见顺序、Shift 连选、Ctrl/⌘+A、页头原位「退出选择」、多选隐藏星标、「已在待发送」标记、「✓ 已加入」胶囊；`library-layout.css` 补底栏、选中框、压暗、浅色主题描边与底部留白。契约 §「选择特效」已同步。
- **验证**：Playwright 深色 / 浅色两主题逐步截图已查验；实测页头「导入来源」x 坐标进入前后均为 1207，Shift 连选 4 条，Ctrl+A 选中墙上 30 条，取消全选、Esc 退出正常，确认提示为「已加入待发送 3 个特效 · 撤销」，再进多选 3 张卡带「已在待发送」，页面无脚本错误；`npx tsc -b`、`npm run lint`、`npm run build`、`node --test`（197/197）已通过。
- **边界**：触感主题与窄窗只按规则推断，未单独截图；参考片库共用组件只做了向后兼容，未截图回归。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效卡右上角「加入」与收藏按钮对齐

- **问题**：用户截图里卡片右上角 + 按钮比 ☆ 高出一截。原因是 `library-buttons.css` 给 `.fxc-add` 初始 `translateY(-3px)`，只在 `:hover` / `[data-added]` / 自身 `:focus-visible` 时归位；`card-details.css` 却在整卡 `:focus-within` 时就把它显示出来，键盘聚焦卡片时按钮可见但位移没归位。
- **改动**：归位规则补上 `.fxc:focus-within .fxc-add`，与显示条件一致。顺带把 `tests/fx-display.test.mjs` 里 `wipe-transitions` 的期望标题更新为 `Wipe Transitions`（上一轮标题可读化后的既定行为，旧断言未同步）。
- **验证**：Playwright 无头浏览器 Tab 聚焦与悬停两种情况下，+ 与 ☆ 顶边坐标一致（187 / 187、185 / 185），截图已查验；`npx tsc -b`、`npm run lint`（仅既有 warning）、`npm run build`、`node --test tests/*.test.mjs`（197/197）已通过。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效卡标题改为左下角磨砂铭牌，去掉下半张封面的黑色渐变

- **问题**：用户反馈卡片下半张压着整块黑色渐变，观感粗糙，要求整个特效库统一换成更精致的做法。先试过「封面下方单独一条信息栏」，用户认为过于简陋、改变了卡片铺满的设计，已撤回。
- **改动**：`library-layout.css` 中卡片文字层改为左下角一块贴合文字宽度的磨砂铭牌（半透明深底 + `backdrop-filter: blur(14px)` + 1px 内描边，圆角 8px，离边 8px），封面仍铺满整张卡，其余部分原样露出；视频播放时铭牌保留，不再淡出；去掉原本给叠字垫底的封面底部提亮层。上一节「标题区底部渐变加深」由本节取代。读取中骨架卡列宽改为 248px、补 1px 透明边框，与真实卡同高。
- **验证**：Playwright 无头浏览器在 5173 截图核对深色 / 浅色 / 触感三种主题墙面、亮封面（Blur Slide）、悬停播放中的卡片；铭牌位于左下 (9, 9)，宽度随文字，播放时 opacity 为 1，页面无脚本错误，已通过；截图已查验。拦截目录接口截读取中骨架卡，与真实卡宽高对比。
- **边界**：没在桌面窗口里亲手查看；`backdrop-filter` 在桌面端 WebView 里的模糊效果未实机确认（不支持时退化为半透明深底，文字仍可读）。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 去掉转场卡横划拖进度，统一为悬停播放

- **问题**：用户要求去掉转场卡「鼠标左右移动控制播放位置」的设计（截图中卡片底部那根进度竖线），所有卡片统一成悬停预览。
- **改动**：`SilentVideoPreview` 删除 `scrub` 参数、卡片 `pointermove` 监听与 `.fx-scrub` 指示条；`FxContent` 不再给转场卡传 `scrub`；`polish.css` 删除 `.fx-scrub` 样式。删除 11-24 遗留、未入库的临时脚本 `frontend/.fx-scrub-check.mjs`。工作台、参考片时间轴的拖动定位是另外的组件，未改。
- **验证**：`tsc --noEmit` 已通过；`oxlint` 两个改动文件无错误（`SilentVideoPreview` 的 3 条 set-state-in-effect 警告是原有代码）。Playwright 无头浏览器在 5173 悬停转场卡「百叶窗」并左右来回移动鼠标：视频始终在播（currentTime 0.98 → 2.48 → 3.3 秒），没有暂停、没有拖进度条，页面无脚本错误，已通过；卡片截图已查验。
- **边界**：没在桌面窗口里亲手悬停。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效库界面信息层级整理

- **问题**：用户反馈特效库「界面信息比较混乱」。截图核对：类型页签、工具条「分类」下拉、内容区分区导航三处都在按类别切内容，「风格化 51」与「创作风格 51」是同一批卡；工具条 6 组控件、两个「全部」；段标题有的被导航顶替、有的带「小组按名称归类」说明；卡片副行有的是原名、有的是截断的长描述；亮封面上白字读不清；页头下载图标看不出是后台渲染。
- **改动（前半由并行会话完成，本会话接手收尾）**：并行会话在 12:13–12:17 完成页头一行化（类型页签并入标题行、次要动作降为文字按钮）、工具条去掉重复的「全部」、分区导航放进内容区吸顶，以及可播卡去掉「动态预览」角标（`library-layout.css`、`FxLibrary` / `FxMetaBar` / `FxSectionNav` / `FxContent`）。本会话随后：「全部」视图改为按类型分三段（`groupByKind`），段右侧「查看全部 <类型>」切到该页签，无筛选时每段只露 10 张，段内顺序与该类型页签一致，不再显示分区导航；「分类」「来源」两个下拉收进筛选浮层，做成带数量的标签组，生效时在工具条显示可移除小标签；段标题去掉说明文字；卡片第二行只放原名或 14 字以内的短用途（`shortIntent`），完整描述在悬停提示和详情里；标题区底部渐变加深；页头后台渲染改为文字按钮「生成预览」，进行中直接显示进度。契约 `frontend/docs/contracts/fx-library-ui.md` 新增 §11，取代 §6 的工具条与分组规则、§8 的「界面注明」。
- **验证**：`tsc --noEmit` 已通过；`oxlint src/features/fx` 无错误（警告均在本轮未改的 hooks 与既有代码）；Playwright 无头浏览器在 5173 截图核对 1440×900「全部」、点「查看全部」、「镜头」页签、筛选浮层，1100×760、浅色与触感主题、800×720，页面无脚本错误，已通过；截图已查验。800px 宽时发现工具条溢出 337px（`page-chrome.css` 在 850px 以下让范围组占满一行、`polish.css` 在 641px 以上禁止折行，两条叠加把搜索 / 筛选 / 排序挤出容器），已在 `library-layout.css` 给 641–850px 区间的范围组改回按内容宽度，复测溢出为 0。
- **边界**：640px 以下手机宽度未截图；没在桌面窗口里亲手操作；短用途是按标点机械截取，个别描述截出来不像一句完整的话（如「纸面表盘 9 个等大数字沿…」），根治要靠后端补 `displayName` / 短用途（契约 §5）。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效卡排队 / 渲染提示改为左上角胶囊，不再和标题叠字

- **问题**：卡片悬停时显示的「排队中，前面还有 N 条」/「正在渲染预览 N%」是一条贴着卡片底部的横条，而海报卡的标题区也压在封面底部。标题区 `.fxc-body` 是 `.fxc-media` 的兄弟元素，提示层的 `z-index` 只在 `.fxc-media` 里生效，所以两者文字叠在一起（用户截图 `space-camera-moves`）。
- **改动**：`FxRenderStatus` 新增 `compact` 形态，特效墙卡片改用它：左上角一颗 24px 高的胶囊，左边是环形进度（渲染中按百分比画弧，排队 / 准备中转圈），右边是一句短话（「排队中 · 前面 N 条」「渲染中 N%」「即将渲染」「预览失败，打开详情重试」）。胶囊最宽到右上角加入 / 收藏按钮左边；胶囊出现时，同位置的运镜三帧条、转场 A·B 先隐藏（「动态预览」角标已由并行的卡片打磨改动去掉，可播卡不再显示角标；样式里的让位规则对剩下的「仅封面」无影响，两者不会同时出现）。详情弹窗和对比台没有标题叠层，仍用原来的说明块加横条。减少动态效果时环形不转。
- **验证**：`tsc --noEmit` 已通过；`oxlint` 改动的两个文件已通过。用 Playwright 无头浏览器在 5173 特效库先后悬停两张未缓存的卡：`tension-camera-moves` 显示「渲染中 0%」，`terminal-3d` 显示「排队中 · 前面 1 条」，胶囊都在卡片左上角 (9, 9)，角标和三帧条透明度为 0，旧横条不再出现，已通过；两张卡片截图已查验，和标题、按钮都不重叠。
- **边界**：失败状态和浅色 / 触感主题下的胶囊没有截图；没在桌面窗口里亲手悬停。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 开发版后端一直跑 0.1.2 旧包，特效卡悬停看不到预览视频

- **问题**：`scripts/dev-backend.sh` 把 JAR 写死成 `fengmotion-server-0.1.2.jar`。版本升到 0.1.3 后，`mvn package` 打出的是 0.1.3，但 systemd 用户服务启动的一直是 0.1.2，里面没有 `/api/fx-techniques/previews`。悬停请求落到 `/api/fx-techniques/{id}`，返回 404「技法不存在」，卡片一直不出视频。另外，脚本的桌面端检测没有锚定命令行开头，而开发版后端自己的参数里带着安装目录下的 ffmpeg 路径，结果被误判成桌面端、直接退出。
- **改动**：脚本改为取 `backend/target/` 里版本号最新的 JAR（`sort -V`），可用 `FENGMOTION_DEV_JAR` 覆盖。桌面端检测改为只认程序本身在安装目录里的进程（`pgrep -f` 的模式以 `^` 锚定安装目录）。`backend/DEVELOPMENT.md` 的启动示例同步改到 0.1.3。
- **验证**：`bash -n` 已通过；`mvn -DskipTests package` 重新打包 0.1.3 已通过。8091 临时后端（隔离数据目录）：previews 接口返回 200，识别 328 个场景；插队渲染 ready；视频文件返回 200，Range 请求返回 206，h264 640×360，4.4 秒；以上已通过。经用户同意重启 8090，由 systemd `fengmotion-dev-backend` 拉起 0.1.3。用 Playwright 无头浏览器在 5173 特效库悬停两张未缓存的卡（`crash-zoom-punch`、`cursor-flyover`）：卡片显示渲染进度，约 16 秒和 23 秒出片后视频自动播放，无报错，已通过；卡片截图已查验。
- **边界**：第一次悬停 `basic-3d-scene` 时，60 秒内卡片没挂上视频，但后端已出片，之后没能复现。推断是测试脚本在页面布局变化时丢了悬停。T3 Code 预览不出截图帧，没有在桌面窗口里真机悬停。安装包缺能力库的问题本次没改。
- 部署状态：本机开发服务（8090）已更新；源码未提交；桌面安装未更新。

### 2026-11-25 · 诊断落库，重开会话后仍显示在所属回复下面

- **问题**：上一批诊断只在流式过程中挂到回复上，后端没有保存，重开会话、读回历史后就没了。
- **改动**：`chat_messages` 新增 `diagnostics_json` 列（`DatabaseMigration` 给旧库补列，旧消息为 NULL）。`ChatReplyListener.onDiagnostic` 在发 SSE 帧的同时按 kind 去重收集（同一种只留最后一条，顺序与前端 `addAiDiagnostic` 一致）；正常完成、停止、未完成、外部引擎四处保存都带上诊断，空数组存 NULL。`ChatMessage` / 仓储 / 映射 / `ChatMessageResponse` 加 `diagnostics`，completed 帧也带上同名字段。`ChatMessage` 保留旧的 16 参构造器，其他调用方不用改。前端 `ChatMessage` 契约类型加 `diagnostics`，`sessionMapping.toViewMessage` 读回时只保留已知的四种 kind。
- **验证**：后端 `ChatMessageRepositoryTest`、`ChatReplyStoreTest`、`ChatSseWriterTest`、`DatabaseMigrationTest`、`UnfinishedTurnTest`、`ChatMessageServiceTest`、`CreationSessionBridgeTest`、`ModuleLayoutTest` 共 47 项已通过（新增诊断往返、旧库补列、completed 帧带诊断的断言）；前端 `tsc -b`、`lint`、`node --test` 197 项已通过（新增诊断读回用例）。界面未截图核对。
- **边界**：本次改动前存下的回复没有诊断，读回后仍不显示。仅源码，未替换运行中 8090 或桌面 JAR。

### 2026-11-25 · 诊断挂到所属回复、历史图片附件显示缩略图（对话界面审计第五批：11、13）

- **问题**：⑪压缩 / token 上限 / 重试等诊断只取最后一条回复，前面各轮的诊断翻回去就看不到。⑬历史消息里的图片附件只有 `fileId`、没有地址，只能画成文件卡片。
- **改动**：新增 `DiagnosticsDivider`，挂在 `AiMessageBlock` 每条回复下面，按该条 `m.diagnostics` 显示，token 上限用警示色。后端 `UploadController` 新增 `GET /api/uploads/{fileId}`：路径走 `UploadService.resolve`（id 格式校验、限定附件目录、不跟随软链），只放行四种栅格图片，类型按落盘扩展名映射（不依赖 Spring 自带 mime.types），其余一律 404。前端 `chat.attachmentUrl(fileId)` 用 `http.url` 拼完整地址；`ConversationThread` 只给带 `fileId` 的图片附件取地址；`ChatMessage` 拆出 `AttachmentView`，图片加载失败退回文件卡片。测试 profile 新增 `fengmotion.upload-root: ./target/fengmotion-test-uploads`，此前不带 `-D` 跑测试会把附件写进用户真实数据目录。
- **验证**：后端 `ModuleLayoutTest,UploadControllerTest,UploadServiceTest` 19 项已通过（新增 `UploadControllerTest` 5 项）；前端 `tsc -b`、`lint`、`build`、`node --test` 已通过。界面未截图核对。
- **边界**：当时诊断只在当轮流式过程中挂到回复上，历史读回不带诊断（已由上面「诊断落库」一节补上）。仅源码，未替换运行中 8090 或桌面 JAR。

### 2026-11-25 · 滚动跟随、切回保留阅读位置、「回到最新」防抖（对话界面审计第四批：9、10、12）

- **问题**：⑨只有用户输入后 800ms 内发生的滚动才算「翻走了」。拖着滚动条停一下再拖、触控板惯性滚动都超过这个时间，跟随关不掉，新内容一来就把人拉回底部。⑩切换会话时无条件滚到底，原来看到的位置丢了。⑫一离开底部「回到最新」按钮就出现，贴着阈值来回滚动时会闪。
- **改动**：新增纯函数 `model/scrollFollow.nextFollow`，只看滚动方向：往上移动超过 1px 且不在底部就停止跟随；回到底部 25px 以内恢复跟随。程序自己的滚动只会往底部去，不会被误判。`useScrollFollow` 重写：去掉时间窗口；新增 `key` 参数，按会话记住阅读位置（页面内有效，刷新后清空）。切回时，原来在跟随就回到底部；原来翻在中间，就等内容长到足够高再放回原位置，最多等 1 秒。等待期间用户自己滚动，就以用户为准。按钮离开底部 150ms 后才显示，回到底部立即隐藏。`Conversation.tsx` 去掉切换会话时无条件 `toBottom()` 的 effect，改为传 `activeSessionId`；切回仍在跑的会话时，`pending` 重新变成 true，用 `resumeRoundRef` 跳过这一次滚到底。工作台右栏 `RightPanelThread` 传 `currentSession.id`。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0；改动文件只有 `Conversation.tsx:253` 一条既有告警）、`npm run build`、`node --test tests/*.test.mjs` 196 项（新增 `scroll-follow.test.mjs` 5 项）均已通过。另用挂真实 hook 的临时页（用后已删）在无头 Chromium 里实测：每步间隔 1 秒往上滚 100px，跟随关闭，内容再增高 400px，位置仍停在 1800；离开底部 40ms 时按钮未出现，290ms 时出现；在 A 翻到 600，切到 B 再切回 A，位置仍是 600。页面无报错。
- **未验证边界**：「原来贴底的会话切回时回到底部」没有测出效果（临时页的 B 会话内容不足一屏），属于推断。没有在真实对话页和工作台右栏手动滚动实测；触控板惯性滚动没有真机测试。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 工具终态、转后台、空正文操作条、用户时间戳（对话界面审计第三批：5–8）

- **问题**：⑤失败或断线结束的回复里，没收到结果的工具调用没有任何终态标记，看起来像还在跑；过程区收起后的标题写死「已完成」，失败的轮次也这样显示。⑥转后台（`background` 帧）只清了等待状态，回复本身还停在流式态：动画不停，操作条不出现，也不能复制。⑦操作条只在有正文时显示，只调用了工具就失败的回复看不到重试按钮和时间。⑧用户消息不显示时间。
- **改动**：`toolCallsToTasks` 新增 `turnFailed` 参数（不叫 `failed`，因为组内已有同名的失败次数变量）：这一轮失败、且已不在流式中时，没收到结果的步骤标红色「未完成」。`AiMessageBlock` 与 `ProcessDrawer`（含工作台右栏 `WorkbenchAiContent`）都传入 `m.failed`。`ProcessToggle` 新增 `state` 参数，按结果显示「已完成 / 未完成 / 已停止」，对话页和工作台右栏都已接上。`useServerReply.onBackground` 改为调用 `settleAiMessage` 结束流式态。`AiMessageBlock` 的操作条显示条件改成「已结束且有正文、失败、停止、工具调用或思考之一」；`MessageActions` 在没有正文时不渲染复制和朗读按钮。用户气泡在 `.cm-user-actions` 一行显示相对时间（悬停或聚焦时出现，`title` 里是完整时间），与回复时间的显示规则一致。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0，改动文件无新增告警）、`npm run build`、`node --test tests/*.test.mjs` 191 项（`stopped-reply.test.mjs` 新增 1 项）均已通过。另做了一个挂真实组件的临时核对页（用后已删），用 `scripts/capture-themes.mjs` 截了 dark / light / tactile 三张 1100×700 图并读图核对：用户消息下方显示相对时间；失败那一轮的标题为「未完成」，`node render.mjs` 一步标红色「未完成」。DOM 探测确认失败回复的操作条已渲染，里面有「重试这一轮」和时间，没有复制和朗读；它不是最后一条，所以透明度为 0，悬停才显现，符合设计。
- **未验证边界**：没有接真实后端复现失败、断线和转后台；后端已不发 `background` 帧，这条修复只覆盖旧后端或兜底路径。窄窗与工作台右栏未截图。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 流式状态按会话隔离，切回会话能接上在途回复（对话界面审计第二批：3）

- **问题**：①切到 B 会话时，合并逻辑只装 B 的消息，A 正在输出的回复被整条挤出列表；之后到达的文字找不到这条消息，全部丢掉；切回 A 只剩「正在回复」，要等这一轮跑完重读历史才出现。②切走后 A 那一轮的回调还在写组件级的阶段、用量、上下文读数、后台任务和提示，这些会显示在 B 上；切换会话时也没清掉本轮痕迹。③切回仍在跑的 A 时停止入口已被清空，点停止没反应，计时器从 0 重新数。
- **改动**：`conversationRound` 新增纯函数 `streamingElsewhere`，`Conversation.tsx` 在服务端会话合并与草稿装载时都保留别的会话正在流式的回复（显示一律按 `sessionId` 过滤）；草稿写回改为只取本会话的消息。`useServerReply` 新增 `scoped(sessionId)`：本轮状态的 setter 先核对 `activeSessionRef`，这一轮的会话不在屏幕上就不写；停止逻辑抽成 `stopReply(sessionId)` 导出。切换会话时额外清空计时起点、停止中状态和 `clearRoundTrace()`；切回仍在跑的会话时，用 `chatStreamManager.get(sid).startedAt` 恢复计时，并补上 `streamStopRef = () => stopReply(sid)`。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0；改动的三个文件只剩 `Conversation.tsx:253` 的既有告警）、`npm run build`、`node --test tests/*.test.mjs` 190 项（`conversation-merge.test.mjs` 新增 1 项）均已通过。
- **未验证边界**：没有接真实后端做「A 输出中切到 B 再切回」的实测；工具调用、思考这类按消息 id 写入的内容推断能接上，但切走期间的阶段和用量不会补回，切回后从下一帧开始显示。工作台右栏未改。本批没改样式，截图未执行。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 断线、重放过期、完成后闪空不再删回复（对话界面审计第一批：2、4、1）

- **问题**：①回复流一抖动就先报错，界面收到后删掉正在输出的回复，重连成功后的文字没有地方显示；②实时缓冲过期（`turn_replay_expired`）被当成失败，已存好的结果不再读回；③回复刚完成、历史还没读回时，会话消息数组一换，这条回复就闪没，重读失败就再也不出现。
- **改动**：`chatStream.ts` 中，传输抖动静默重连，只在重连次数用完时报错，并附上最后一次原因；`session_busy` / `turn_not_running` / `turn_replay_expired` 是终态码，报一次就停（`rawCode` 收窄为字符串）。`useServerReply` 中，重放过期时用 `useChat.settleAiMessage` 保留内容、结束流式态，再强制重读历史；其他错误时回复已有输出就 `failAiMessage` 标失败，不删；`completed` 之后的错误不改动消息；回复上已挂失败说明时，底部不再重复提示。新增纯函数 `conversationRound.mergeServerMessages`：用服务端历史替换列表时，保留流式中的回复，以及服务端最后一条用户消息之后、服务端还没有回复时的本地回复；服务端一有这一轮的回复就以服务端为准。`Conversation.tsx` 改用它。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0，只有既有告警）、`npm run build`、`node --test tests/*.test.mjs` 189 项（新增 `conversation-merge.test.mjs` 7 项）均已通过。
- **未验证边界**：没有接真实后端复现断线、重放过期和完成后闪空。本批没改样式和布局，失败与已停止的展示沿用既有样式，截图未执行。后端未改动。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 停止生成后回复不再消失

- **问题**：点停止后，这一轮的回复从界面上整条消失。原因有两层：后端停止时只发 `stopped` 帧，不保存已输出的内容；前端收到停止确认后调用 `removeMessage` 删掉半截回复，提示语也写着「这条回复没有保存」。
- **改动**：后端 `chat_messages` 新增 `status` 列（`DatabaseMigration` 给旧库补列），`ChatMessage` / `ChatMessageResponse` 带 `status`。`ChatStreamService.saveStopped` 在三条停止路径（DSH 正常结束、IO 中断、原生引擎）都把已输出的正文、工具调用、思考存成 `status=stopped` 的回复；`stop()` 关进程后最多等 5 秒，等这一轮存完再返回。前端 `useChat.stopAiMessage` 保留内容并标 `stopped`（空占位才撤掉），对话页、工作台右栏的停止处理都改用它，随后重读历史；`sessionMapping` 读回 `status=stopped`；回复下方显示「已停止」，没收到结果的工具调用显示「已停止」；提示语改为「已停止生成，已输出的内容已保留」。
- **品牌字样**：代码、注释、文档中参考项目的名称已全部换成中性描述，设计文档改名为 `frontend/docs/design/对话界面优化方案.md`。
- **验证**：后端编译通过；定向测试 `ModuleLayoutTest`、`Chat*Test`、`CreationSessionBridgeTest` 共 109 项通过，`UnfinishedTurnTest`（新增 3 项）等 28 项通过。前端 `tsc -b`、`lint`（`useReplyStreamState.ts` 警告从 6 条降到 3 条，其余文件无新增）、`build`、`node --test` 182 项（新增 `stopped-reply.test.mjs` 3 项）已通过。
- **未验证边界**：没有在真实后端会话中点停止实测；后端全量 `mvn test` 未执行；运行中的 8090 服务与桌面安装未替换。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 对话正文流式输出改为分块渲染、整块淡入（参考开源对话客户端源码）

- **改动**：撤掉上一版的「按整行放出」。读参考实现的源码（MIT 许可）后改用它的做法。`frontend/src/features/chat/hooks/reply/useCoalescedText.ts`：增量每 50ms 合并一次再渲染，收到多少显示多少，不另控节奏（参考实现在服务端 `ThreadLiveEventCoalescer` 做同样的 50ms 合并）。`model/markdownBlocks.ts`：`splitMarkdownBlocks` 在空行处分块，`MarkdownText` 每块 `memo`，写完的块不再重新解析；`holdBackIncomplete` 暂扣还没成形的尾巴（空代码块开头、没有分隔行的表头、正在写的一行里没闭合的行内代码和加粗）。`markdown.css`：根节点带 `data-streaming`，新插入的块、列表项、表格行、行内代码与文件标签用 `@starting-style` 淡入一次，只动透明度、600ms。`components/StreamedText.tsx` 是外壳。已删除 `LineRevealText`、`useLineReveal`、`lineReveal.ts`、`markdownReveal.ts`。右栏兜底路径 `ChatMessage` 也改用 50ms 合并，逐行淡入去掉模糊和位移。
- **修复**：行内代码和文件标签不跟着正文淡入（用户截图红框）。原因是旧插件只给纯文字包淡入 span，行内元素直接冒出来；另外反引号闭合前会先露出原文，再跳成标签。
- **顺带修复**：`MarkdownText` 的组件表改为模块级常量。原先每次渲染都新建，流式中每来一批，代码块就整块重挂。另外补回 `.md ul / ol` 的列表符号：Tailwind 基础层把它清成了 none，这个问题改动前就存在。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0，改动文件无警告）、`npm run build`、`node --test tests/*.test.mjs` 179 项（新增 `markdown-stream.test.mjs` 8 项，删除 `line-reveal.test.mjs` 7 项）已通过。无头 Chromium 临时测试页挂真实组件，模拟逐 token 推送（每 16ms 1～4 字）：深 / 浅 / 触感三套主题下，流式中节点重建 0 次、可见内容回缩 0 次，收尾前后高度都是 477px（已通过）；减弱动效下不淡入（已通过）；截图已查验，文件标签和所在行一起淡入。临时测试页已删除。
- **未验证边界**：真实后端流与 Electron 窗口内未实测；工作台右栏未截图；GPU 下淡入帧率未测。
- 部署状态：仅源码（未提交，桌面安装未更新）。

### 2026-11-25 · 特效卡预览视频后台渲染、导入 TSX 只出静帧、打包带上特效源码

- **后端**：`FxPreviewRenderJobs` 是单线程渲染队列：悬停 / 详情页可插队（最多 8 条），批量渲染可暂停、恢复、取消，结果按场景指纹缓存到 `<data-dir>/fx-previews/`。`render-fx-preview.mjs` 只 bundle 一次，由常驻进程逐条输出 640×360 静音 mp4。`FxPreviewController` 提供 `/api/fx-techniques/previews` 系列接口（契约见 [fx-library-ui.md §10](frontend/docs/contracts/fx-library-ui.md)）。GitHub 导入的 TSX 由 `FxImportStills` 在导入响应返回后于后台出静帧，并写回 `previewImageUrl`；依赖不全的条目跳过，原因记入日志。
- **前端**：悬停时的加载 / 排队提示、后台渲染面板、详情页单条生成（`FxPreviewRenderPanel`、`FxRenderStatus`、`useFxPreviews`、`fxPreviewService`）。
- **桌面打包**：`prepare-backend-resources.mjs` 新增第 5 步，按 `locateSources()` 期望的布局，把 `frontend/src/fx-original/*`、`frontend/src/remotion/shims`、`frontend/public/textures` 拷到 `electron/resources/fx-sources/`（约 14 MB），校验步骤抽查关键文件。运行依赖补上 `@remotion/google-fonts`：`remotion-scenes/src/common/fonts.ts` 引用了它，而预览是所有场景一起 bundle 的，缺它会整批失败。`electron-builder.config.mjs` 的 `extraResources` 加上 `fx-sources`；步骤编号统一为 1/7~7/7。
- **验证**：两个脚本执行 `node --check` 通过，`npm run build:shell` 通过（已通过）。按新布局拷到临时目录后，用 `render-fx-preview.mjs --list --sources <临时目录>` 读到 328 条场景，与开发态逐条一致（含指纹）（已通过）。后端定向 `mvn test`（`ModuleLayoutTest`、`FxGithubImportControllerTest`、`FxTechniqueApiTest`、`FxPreviewRenderJobsTest`、`FxPreviewStoreTest`、`SourceKindConfigTest`，隔离数据目录）28 项 0 失败；后端 `node --test src/test/*.test.mjs` 13 项通过；前端 `npx tsc -b`、`npm run lint` 退出码 0（只有警告没有错误，警告分布在全仓既有文件中）；等聊天流式改动停止写入后，在 `frontend/` 下重跑 `node --test 'tests/**/*.test.mjs'`，189 项 0 失败（已通过；之后聊天会话又新增测试，190 项那次不是本节跑的）。
- **打包产物实测**：`npm run resources` 7 步全部通过（fx-sources 12.6 MB，`remotion/node_modules/@remotion/google-fonts` 为 4.0.519）。把 `resources/remotion` 与 `resources/fx-sources` 拷到上层没有 `node_modules` 的隔离目录，按后端方式设置 `FENGMOTION_NODE_MODULES` 后启动 `--worker`：328 个场景一次 bundle 成功（57 秒，含首次下载浏览器）；`BackgroundAurora`（组件特效，经 `common/fonts.ts` 引用 google-fonts）与 `crash-zoom-punch`（镜头，用 `textures/live` 贴图）都输出了 640×360 mp4（已通过）。两条各抽一帧目视核对：极光与「AURORA」文字、贴图卡片与中文字段都正常（已查验）。
- **Linux 安装包实测**：`npm run dist:linux` 退出码 0，约 3 分钟出 `FengMotion-0.1.3-x86_64.AppImage`（437 MB）；随包 `java --version` 为 OpenJDK 21.0.12.1，`fx-sources` 15 MB，google-fonts 4.0.519（已通过）。用临时 `XDG_CONFIG_HOME` 启动 AppImage，数据目录落在隔离位置，不碰真实库：随包后端 38 秒启动，`GET /api/fx-techniques/previews` 返回 `available: true`、`total: 328`；`POST /previews/request` 插队 `BackgroundAurora`（约 40 秒，含渲染进程首次启动 23 秒）与 `crash-zoom-punch`（约 15 秒）都变为 `ready`，经 `/previews/files/` 取回 640×360 h264（180 帧 6 秒、132 帧 4.4 秒）（已通过）；抽帧目视正常（已查验）。关闭应用后随包后端正常退出，8080 释放、挂载卸载、无残留进程（已通过）。
- **顺带修复**：校验步骤里 `JRE:` 一行原先为空——`java -version` 输出到 stderr，`execFileSync` 只取 stdout；改用 `--version`，只影响日志，不影响产物（`node --check` 通过，用打包目录的 java 验证能打印版本，已通过）。
- **发现的既有问题（未修）**：安装态特效库是空的。后端日志「能力库未导入：capabilities 目录不存在」，`/api/fx-techniques` 返回 0 条；已装 0.1.2 的日志里也有同一句，本轮之前就存在。原因：`fengmotion.retrieval.capabilities-dir` 默认是相对路径 `capabilities`，开发态靠后端工作目录恰好在工作区根才读到仓库外的 `capabilities/`（172 MB，去掉 `.git` 约 101 MB）；桌面壳不传这个参数，打包也不带能力库。另外 AppImage 把 `dist/capability-assets` 打进了 `app.asar`，壳按 `resources/../dist` 找不到，Java 也读不了 asar，所以海报映射同样缺失。修复需要决定是否让安装包多带约 100 MB。
- **未验证边界**：特效库卡片列表为空，所以安装态界面里的悬停预览、后台渲染面板没有实测，只经接口验证了渲染链路；`--stills` 导入静帧未在打包产物上跑；Inter 字体由 google-fonts 在渲染时联网获取（推断），离线表现未测；Windows / macOS 未执行；后端全量 `mvn test` 与界面截图未执行。
- 部署状态：仅源码。

### 2026-11-25 · 原型：特效卡悬停预览移入跨站 iframe（未接入卡片墙）

- **目的**：重场景在主窗口里渲染时，和应用界面共用渲染进程，会把整页拖慢。改为全页只放一个跨站 iframe（独立预览页），让站点隔离把它放进独立的渲染进程。
- **新增**：`frontend/fx-preview.html`、`frontend/src/fx-preview/main.tsx`（只负责挂载）、`frontend/src/fx-preview/FxPreviewApp.tsx`（单个播放器，接收 show / play / pause / seek / hide 消息，靠 token 丢弃过期请求，画出首帧后回报 ready）、`frontend/src/features/fx/components/fxIsolatedPreviewProtocol.ts`（消息协议）。卡片墙尚未接入；`vite build` 入口未加这个页面，打包产物里没有。
- **测量**（临时脚本 `frontend/.tmp-fx-isolation.mjs`，无头 Chromium，软件渲染，带 `--site-per-process`；平均每帧 ms，空闲 16.4）：跨站 iframe 拆成了独立进程，同站的没拆（已查验）。deck-deal-flyin 主界面从 125～167 降到 26～27；neon-triple-marquee 仍为 131～167，没有改善；steep-tilt-glide 两次结果是 28 和 109，不稳定。结论：卡在 JS 计算的场景能和主界面隔开；卡在合成和光栅化的场景（大面积模糊、3D）仍会拖慢主界面，因为这一步在共用的 GPU 进程里完成。软件渲染会放大这部分开销。
- **未验证边界**：Electron 45 默认是否给跨站 iframe 开独立进程，未在真实窗口验证；GPU 下的表现未测。`npx tsc -b`、`npm run lint` 退出码 0，新文件没有警告（已通过）；`npm run build` 未执行。
- 部署状态：仅源码（原型）。

### 2026-11-25 · 特效卡悬停：封面到播放画面无缝衔接（重场景待定）

- **原因**：悬停时 `FxOriginalWavesPreview` 先铺 `#08090b` 黑底 +「正在加载画面帧…」，外层 `Suspense` 也有一层加载占位，封面、三帧条同一瞬间撤下，场景模块加载完才出画面（实测占位停留约 360ms）。播放器统一从 `min(30, 时长×25%)` 起播，封面取帧位置各不相同（如 steep-tilt-glide 为第 107 帧），淡出后画面还会再跳一次。
- **修复**：预览组件新增 `seamless`（卡片模式）与 `startFrame`。卡片模式下预览层叠在封面上方，加载期间透明、不出占位，播放器挂载并过两帧后标记 `data-ready` 才淡入（160ms）并开始播放；起播帧取 `manifest.json` 的封面 `frame`。三帧条、A/B、「动态预览」角标、标题改为 `:has(.fx-original-preview[data-ready])` 时才淡出；只有预览视频的卡片沿用悬停即隐。预览组件（含播放器）在墙面空闲时预取（新增 `fxPreviewLoader.ts`），场景模块在 `pointerenter` 时预取。对比台不传 `seamless`，行为不变。
- **验证**：`tsc -b`、`npm run lint` 退出码 0，改动未新增警告（已通过）。无头浏览器悬停 steep-tilt-glide：加载占位全程未出现，悬停后约 40ms 截图仍为完整封面，约 840ms 画面就绪后标题才隐去（已查验）。
- **重场景（未修，待定方案）**：无头浏览器逐张悬停 328 张原片卡，全部加载成功；45 张偏重（平均每帧 > 25ms 或 p95 > 40ms），最重为 steep-tilt-glide 197ms、neon-triple-marquee 193ms、deck-deal-flyin 163ms，多为 3D / 大面积模糊的镜头类。软件渲染，数值只作排序参考（已通过）。steep-tilt-glide 播放时「加入待发送」按钮图标未绘制，推断为重场景拖垮合成，未证实。
- **未验证边界**：真实 GPU 窗口未截图（预览面板不出帧）；对比台未回归；`npm run build` 与 `node --test` 未执行。
- 部署状态：仅源码。

### 2026-11-24 · 修复特效库组件特效「原始画面加载失败」

- **原因**：`remotion-scenes` 的 204 个场景都通过 `common/fonts.ts` 引用 `@remotion/google-fonts/Inter`。场景只在悬停时动态导入，Vite 启动时扫不到这个依赖，第一次悬停才在运行中重新预构建，已发出的旧哈希请求一律返回 504，所以这 204 个场景都导入失败。`video-shotcraft` 的 124 个场景不受影响。
- **修复**：`frontend/vite.config.ts` 新增 `optimizeDeps.include: ['remotion', '@remotion/player', '@remotion/google-fonts/Inter']`。three / motion-blur 已由 `resolve.alias` 映射到占位实现，不需要预构建。只影响开发服务，生产构建会把依赖一起打包。
- **验证**：在开发服务里把 328 个原始场景模块逐个导入：修复前 124 成功、204 失败，修复后 328 成功、0 失败（已查验）。特效库墙面 379 张卡片中带原始画面的 328 张，每隔 10 张聚焦一张，共 33 张，都加载成功；百叶窗、aurora-bloom-bg-flip、DataBarChart 三张读出了实际渲染内容（已查验）。
- **未验证边界**：没有逐张核对全部 328 张卡片的画面；没有在打包后的桌面应用里复现。
- 部署状态：仅源码。

### 2026-11-24 · 特效库按类型重划：组件特效 / 镜头 / 创作风格 + 细分类

- **后端**：新增 `FxStates.Kind`（`component` 组件特效 / `shot` 镜头 / `style` 创作风格），类型由 `fx/sources.yml` 每个来源的 `kind` 声明，不按名字猜：`remotion-scenes` → 组件特效、`video-shotcraft` → 镜头、`lemo-opuscar` → 创作风格。读到未知值回落为组件特效，不抛错。`fx_techniques` 新增 `kind`、`subcategory_label` 两列（`schema.sql` 与 `DatabaseMigration` 补列，老库补列后为默认值，启动时能力库重导入写回真实值）；`FxTechniqueResponse` 新增 `kind`、`subcategoryLabel`。
- **前端**：墙面顶部按类型切换（全部 / 组件特效 / 镜头 / 创作风格，带条数，0 条的类型不显示）；镜头与创作风格按细分类分组（`groupBySubcategory`），组件特效仍按原分类；卡片显示「类型 · 细分类」。
- **风格预览**：`scripts/fx-generate-style-previews.mjs` 用无头浏览器逐帧录制 lemo 风格 demo（4 秒、12fps），输出到 `public/fx-style-previews/` 与 `manifest.json`；录不了的写进 `skipped` 并附原因，界面如实只显示封面。`FxLibrary` 在后端没有预览视频时用录好的片段补上，卡片悬停、详情、对比台都能播。
- **测试**：`SourceKindConfigTest`（5 项）已通过；前端 `tsc -b`、`lint`、`build`、`node --test`（171 项）已通过（与 GitHub 导入同一轮执行）。
- **未验证边界**：按类型切换与分组后的墙面**未截图**；风格预览最终 51 条中录成 23、跳过 28（原因写在 `manifest.json` 的 `skipped`：没有 `window.render` / 30 秒内未就绪 / 帧渲染超时；另有 `game-show` 全程黑屏、`halftone-dossier` 只有空白纸面，经 25 帧总览图目视核对后降为跳过并删除文件），录成的 23 条已目视核对有内容（已查验）；跳过的风格只显示封面，要补需改 demo 或放宽超时；后端全量 `mvn test` 未执行。
- 部署状态：仅源码。

### 2026-11-24 · GitHub 导入支持 SKILL.md / style.json 与「导入为」

- **后端**：`FxGithubImportController` 认 `*.tsx`、`SKILL.md`、`style.json` 三种文件；每个文件可带 `kind`（`component` / `shot` / `style`），为空时 TSX → 组件特效、其余 → 创作风格。SKILL.md 读 front matter `name` / `description`，style.json 读 `cn` / `en` / `line_cn` / `category_cn`；文件里没有的字段留空。
- **前端**：`CapabilityImportDialog` 识别规则与后端一致；SKILL.md / style.json 识别时读内容取名称与说明（最多 200 个）；每条显示文件类型标签和「导入为」下拉（共享 `MenuSelect`），提交时带 `kind`。标题、说明、按钮、提示文字不再只写 TSX。
- **测试**：新增 `FxGithubImportControllerTest`（5 项：三种文件识别、其他文件拒绝、不安全路径拒绝、默认类型、`kind` 覆盖与非法值）。
- **验证**：前端 `tsc -b`、`lint`（0 error，本文件无新增 warning）、`build`、`node --test`（171 项）已通过；后端定向 `ModuleLayoutTest,SourceKindConfigTest,FxGithubImportControllerTest`（12 项）已通过。
- **未验证边界**：对话框**未截图**、未连真实 GitHub 仓库实测识别与导入；前端 front matter 只解析单行 `key: value`，与后端 `FrontMatterSource` 的差异未逐项核对（推断）；后端全量 `mvn test` 未重跑。
- 部署状态：仅源码。

### 2026-11-24 · 特效库第四轮：按类展示形态、小组、合成横排与对比台

- **分区与密度**：「按分类」时墙顶有分区导航条（只跳转、不筛选）；分段顺序运镜 → 转场 → 粒子 → 文字 → … → 合成。运镜 16:9 大卡、粒子方卡、其余 216px / 16:10。按类重取封面帧并重新生成封面（`public/fx-original-posters/`）。
- **卡片**：分组时去掉 `Transition` / `Particle` / `Text` 前缀；10 个粒子与 10 个 remotion 转场有前端中文短名对照表，原名保留为副名。转场卡左右 A / B 标记、鼠标横划拖进度；运镜卡左上「起 · 中 · 止」三帧胶片条（原片截帧）。转场卡封面改 `cover`，去掉上下黑边。
- **小组**：转场 25 条按擦除 9 / 闪切 5 / 形变 6 / 运动 5，粒子 10 条按庆祝 3 / 自然 3 / 能量 4（`fxDisplay.SUBGROUPS`）；段标题旁注明「小组按名称归类」，这是前端按名称归的类，不是来源数据；未登记条目进「其他」。
- **合成横排**：293 条按「来源 + 子类」分 30 组，大组在前，每组一行横向滚动，「查看全部 / 收起」展开成网格；有搜索词时退回平铺，结果不被分组拆散。详情的上一条 / 下一条改用与墙面一致的顺序（`wallOrder`）。
- **对比台**：多选底栏新增「对比」（2~4 个可用），弹窗并排同步循环，以最长一条为一轮、每轮一起回到第 0 帧；原片走 Remotion `seekTo`，动态预览视频走 `currentTime`，只有封面的写明「只有封面，不能播放」。共享 `PickBar` 新增可选 `extra` 插槽，参考片库不传、行为不变。
- **验证**：`tsc -b`、`lint`（0 error）、`build`、`node --test`（169 项）已通过；1440×900 三主题截图已查验（胶片条、转场 / 粒子小组、合成横排 / 展开 / 搜索平铺、对比台）。
- **未验证边界**：对比台只实测了 3 个 remotion 转场，视频预览路与 4 路未实测；同步精度靠肉眼，未逐帧测量；窄窗（< 760px）对比台单列未截图；「烟花」封面几乎全黑（取帧过早）未修；粒子小组每行只有 3~4 张，右侧留白。
- 部署状态：仅源码。

### 2026-11-24 · 出片提速第 1 轮：浏览器固定缓存、打包缓存、画质分档与自适应超时

- **浏览器固定缓存**：根因是 Remotion 从 cwd 向上找最近的 `package.json`，渲染时 cwd 在临时副本里，于是每次出片都把约 92MB 的 Chrome Headless Shell 下载进临时目录，结束时连目录一起删掉，本机每次多花约 165 秒（实测）。新增 `resolveBrowser`，按这个顺序取浏览器：显式路径 → 共享依赖旁已有、且版本一致的浏览器 → 固定缓存目录（`FENGMOTION_BROWSER_CACHE`，未设置时用平台用户缓存目录下的 `fengmotion/remotion-browser`）→ 下载到固定缓存目录。下载时加目录锁，多个渲染同时缺浏览器也只下一次。stderr 输出 `stage browser <来源>` 和 `stage browser-download N%`，结果 JSON 带 `browserSource`。
- **stdout 只输出结果**：两个渲染入口都调用 `routeLogsToStderr()`，把 Remotion 日志（例如浏览器下载进度）转到 stderr；`emitResult` 仍写原 stdout，失败结果也改走它。
- **打包缓存**：时间线采集前缀由 `randomUUID()` 改为固定的 `fengmotion-timeline-v1-`（前缀会写进打包产物，随机值让每次打包内容都不同）；复制可写副本时跳过 `.fengmotion`（只有快照、候选稿元数据和预设记录，候选源码在 `src/shots/`）。新增 `cachedBundle`：键为工作目录全部内容（相对路径 + 大小 + 内容，含生成的装配入口与适配器）+ 入口 + 依赖目录与版本；未命中时打包到暂存目录、写完成标记后整体改名，按最近使用保留 16 条，目录为 `FENGMOTION_BUNDLE_CACHE` 或用户缓存目录下的 `fengmotion/remotion-bundle`，`FENGMOTION_BUNDLE_CACHE_DISABLE=1` 可关闭。不用 Remotion 自带 webpack 缓存：其键含临时副本绝对路径、目录又落在副本里。结果 JSON 带 `bundleSource`。
- **画质档位**：渲染脚本新增 `--quality preview|final`，默认 `final`。不叫 draft，因为 `outputMode=draft` 已表示「只改工作稿、不出片」。`preview` 为 scale 0.5 + crf 28 + veryfast + jpeg 70；缩放后宽高不是偶数时不缩放。回报的 composition 宽高不变，`verifyRender` 照常通过。Java 新增 `ProjectFilmRenderer.Quality` 与四参数 `render` 重载，**只有镜头候选稿预览用 `PREVIEW`**，确认候选稿及其余出片仍为 `FINAL`。
- **分阶段进度与自适应超时**：脚本输出 `stage bundle N%` / `stage bundle <built|cache|uncached|disabled>` / `stage browser <来源>` / `stage render N frames`，渲染时每涨 5% 或每 5 秒写一行 `progress N% frames a/b encoded c`。`ProjectFilmRenderer` 改为每秒检查 stderr 是否增长：连续 `project-stall-seconds`（默认 180）无输出判定卡住；读到帧数后总上限取 `max(project-timeout-seconds, 300 + 帧数 × project-frame-budget-seconds)`（默认 900 / 1.0）。错误码仍为 `render_timeout`，提示区分「卡住」与「超过上限」。
- **实测（本机 Linux，12 核，均为单次）**：「工具链验证」90 帧工程不传 `--browser`，总耗时 169.4 秒 → 12.0 秒（`browserSource: shared`）。共享依赖无浏览器时下载到固定缓存目录 63.2 秒，第二次走缓存 1ms；两个进程同时缺浏览器只下载一次（另一个等锁后走缓存），锁已释放。打包缓存：首次 11.6 秒、命中 3.8 秒；换目录、内容相同仍命中（2.9 秒）；源码追加一行注释后重新打包（7.8 秒），再出一次又命中；三次轨道清单与改动前一致。画质：Autumn 1920×1080 前 90 帧默认 45.9 秒，只放宽编码 37.5 秒，并发 12 反而 44.1 秒，preview 档 13.1 秒；90 帧工程 `preview` 输出 960×540、帧数 90，非法档位 35ms 内报 `invalid_quality`、不开始打包。真实出片时进度行最大间隔约 8 秒（打包阶段），远低于 180 秒卡住阈值。stdout 均只有一行，临时目录均已清理（已通过）。
- **测试**：四个脚本 `node --check` 已通过；定向 Java 测试两轮通过（43 项：`ShotCandidateApiTest` 改为预览校验 `PREVIEW` 档等 6 个类；32 项：含新增 `ProjectFilmRendererTimeoutTest` 4 项）。本机 `mvn` 不在 PATH，用 `~/.local/opt/apache-maven-3.9.11/bin/mvn`。**后端全量 `mvn test` 与 Node 测试本轮未重跑**；`RemotionRenderer`（内置场景）仍是固定 600 秒超时；阶段信息未接入作业状态和前端；Windows/macOS **未执行**。
- 部署状态：仅源码；未替换本机 8090 或桌面安装资源。

### 2026-11-24 · 对话界面打磨（参考开源对话客户端，A–E）

- **行节奏与用户气泡**：轮间距 24px、轮内 12px，消息行带 `data-row-kind`；对话页用户气泡宽度上限 80%，字号 13px / 20px，描边换成内嵌 1px 细环（三主题共用 `color-mix(--fg 9%)`）；时间戳改为悬停或聚焦时才出现，`title` 显示完整时间。工作台右栏的气泡样式没改。
- **正文与代码块**：对话页正文 `--md-fs` / `--md-lh` 由 14/24 改为 13/22（工作台右栏不变）；流式逐行淡入保留，模糊从 5px 减到 3px，行距与 Markdown 段距对齐（10px）；代码块圆角 8px，头部有语言名和复制按钮。
- **过程区**：`TaskList` 的连接线由按行分段改为整组一根主干，依次长出分支（主干 140ms/行，排队 110ms/行，整批不超过 600ms）；读回的历史和 `prefers-reduced-motion` 下不播放。
- **系统分隔线**：新增 `SystemDivider`，本轮未改动工程、诊断（压缩 / 重试 / token 上限，出现上限时用警示色）、已停止生成三类改用分隔线；需要用户处理的提示仍用 `Notice`。「已停止」靠 `REPLY_STOPPED_NOTE` 常量识别。
- **验证**：`tsc -b`、`npm run build` 已通过；`node --test tests/*.test.mjs` 159 项已通过；oxlint 在 HEAD 与工作区都是 281 条，按「文件 + 规则」逐项对比无新增（已通过）。分隔线计算样式读数已通过。预览窗口不出帧，按 `frontend/AGENTS.md` 改用 `scripts/capture-themes.mjs` 无头截图并读图核对（已通过）：三主题下分隔线（含 warn 色）、用户气泡（右对齐、13px / 20px、内嵌细环）、代码块头部（语言名 + 复制按钮）都正常；工作台右栏气泡没受影响（14px / 22px、圆角 10px、无细环）；轮间距 DOM 实测 24 / 12。真实会话里触发三类分隔线**未执行**：截图用的是页内临时插入的同结构节点。方案与落地取值见 [对话界面优化方案](frontend/docs/design/对话界面优化方案.md)。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · 引擎清单共享缓存与全站加载骨架

- **引擎清单共享缓存**：`useHarnesses` 改为全应用共用一份（`useSyncExternalStore`），60 秒内切页面不再重新探测，后台刷新时也不退回 loading。冷启动时 `capabilities` / `harnesses` / 各引擎模型目录各只请求 1 次（原先每个都会请求两遍）；切页面后模型按钮直接显示真 logo（已通过）。
- **模型按钮骨架**：后端引擎探测缓存为 60 秒（`probeCacheMs`），缓存过期后 `/api/harnesses` 实测约 2.5 秒。这期间输入框会挂上 `data-harness-loading`，模型按钮显示扫光骨架，不再显示引擎的占位 ✦；探测失败时也会退出骨架。首次挂载在 flatten 阶段同步挂上标记，宿主变为可见的那一刻就已经是骨架。慢路径首次挂载、强制重测、缓存命中三种情况均已实测（已通过）。
- **加载骨架**：`LoadingState` 新增 `list-row` / `inline` 两种变体；`ChatSkeleton` 改用全局 `fmShimmer`；会话列表骨架改为每行 32px，与真实会话行一致。项目页、参考片库、对话页历史与侧栏、工作台右栏历史、项目文件、版本历史、资源选择器、工作流项目菜单、特效库「加入工作流」、GitHub 导入左栏、特效预览、场景编辑器这几处的「正在读取…」文字或转圈，都换成了沿用真实行类名的骨架，实测骨架高度与真实行一致。只有列表为空时才显示骨架，刷新时仍保留一行提示（已通过）。
- **顺带修复**：参考片库原先的 `.rfc-empty-spinner` 从未定义样式，等待期实际只显示两行字；场景编辑器读取源工程时会露出「新建 Remotion 场景」按钮，点下去会覆盖正在读取的工程。
- **验证**：`tsc -b`、`npm run build` 通过；`npm run lint` 与 HEAD 对比，警告都是 267 条，按「文件 + 规则」统计没有新增；`node --test tests/*.test.mjs` 159 项通过。三主题下各骨架块的底色和扫光颜色逐项读数核对（已通过）；三主题带图截图已查验：在预览页挂展示面板，排出 `LoadingState` 的 grid / list-row / inline 三种变体，深色 / 浅色 / 触感下形状和尺寸都正确，没有串色。浅色和触感下骨架块与底色对比偏弱；扫光动画确实在跑（`::after` 上的 `fmShimmer`），但渐变峰值只有 7% 透明度，截图里几乎看不出来，本轮未调。
- **已有问题，本轮未改**：`scripts/check-harness-access.ts` 11 项中 5 项失败。其中 3 项是 `availabilityOf` 从未检查 `probe.access`，另 2 项是当前后端 Claude / Codex 均为可用、与用例前提不符；另外，脚本注释里的环境变量名应为 `VITE_FENGMOTION_API_BASE`。`api-contract-check` 699 项中 1 项失败，原因是上传会话请求体多出 `projectId: null`，来自提交 3ee22e3。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · 后端子进程治理与产物生命周期收口

- **子进程树终止与敏感信息脱敏**：在 `ProcessOutput` 统一 `terminate(Process)`（清理后代与父进程，等待回收并保留线程中断标记）与 `redact(String)`（对 Bearer/Authorization、`sk-*`、`api_key`/`token`/`secret`/`password` 及 URL 内嵌凭据脱敏）。已接入 `ProjectFilmRenderer`、`RemotionRenderer`、`WorkflowToolRunner`、`ThumbnailService`、`VideoTimelineProbe`、`SourceTargetInspector`、`ShotCandidateService`、`DshLauncher`、`DshDirectTextModel` 与 `DshModelCatalog`（已通过）。
- **DSH 探活超时与临时文件清理**：修复 `DshLauncher.probeVersion` 先阻塞读流再等待超时的问题，改为重定向到有界临时文件后限时等待并限制 64 KiB 读取；`startSdk` 生成的流式插件临时 overlay 在 `DshProcess.close()` 或启动失败时立即删除，不再依赖进程退出才清理（已通过）。
- **备份与封面缓存收口**：`SceneVersionService.restore`、`SceneElementEditService` 与 `ShotCandidateService.commit` 在数据库提交确认后改用 `commitAndDiscardBackup()` 清理 `.fengmotion/restore-backups/` 副本（提交结果不确定时仍保留 pending 供恢复）；`ProjectPosterController` 在视频替换重生成封面后清理同版本的过期 `.webp` 缓存；`ProjectFilmRenderService` 在捕获快照前提前拒绝无效或符号链接 `renders/` 目录；`SceneElementEditService` 补充空项目目录防御（已通过）。
- **验证**：后端隔离测试 `mvn test` **915 项零失败、1 个可选实测跳过**，Node 测试 `node --test src/test/*.test.mjs` **13 项通过**（新增 `ProcessOutputTest` 2 项、`DshLauncherTest` 3 项及 3 项生命周期断言）。
- **未验证边界与部署状态**：未在 Windows/macOS 实机验证；未触发真实外部模型/Remotion 实渲染；仅源码改动，未重新打包 JAR 或替换运行中的 `8090` 服务及桌面安装资源。

### 2026-11-24 · 三主题配色核对（第三轮：LeiBox 输入框）

- **方形模型按钮白块**：窄输入框里只显示 logo 的 `.fm-model-square`，引擎打包样式给它写死了 `#fff` 底，而原有的胶囊规则用 `:not(.fm-model-square)` 把它排除在外。现在 `leiboxStyles.ts` 的 `PILL_CSS` 改为跟随 `syncTheme` 写入的 `--theme-elevated` / `--theme-border` / `--theme-hover`。工作台深色下实测为 `#16171b` 底、`rgba(255,255,255,.08)` 描边（已通过）。
- **发送禁用态**：深色规则只认 `aria-label="发送消息"`，引擎实际用的是「发送」，所以从未命中。现在两种都认，并补上浅色 / 触感的禁用态（淡底配半透明墨色箭头）。三主题读数与规则一致（已通过）。
- **切主题闪白**：全局 `html.theme-switching` 进不了 Shadow DOM，输入框会从上一主题的底色自己渐变 160ms。现在 `useLeiBoxMount.ts` 在主题变化时给 composer 加 320ms 的 `data-theme-switching`，`composerThemeCss` 在此期间禁用过渡。浅→深切换实测：+0ms 即为最终深色，过渡为 `none`，320ms 后恢复（已通过）。
- **全前端写死白底扫描**：CSS 命中 18 处、TSX 命中 1 处，逐条核对后均为带回落值的变量 / 渐变、视频画面上的覆盖控件或深色浮层内的按钮，无需修改（已查验）。
- 对话页与工作台右栏两处输入框，深 / 浅 / 触感共 6 张带图截图已查验。前端 `tsc -b`、`npm run lint`（只有原有 warning）、`npm run build` 已通过，`node --test tests/*.test.mjs` 159 项已通过。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · 三主题配色核对（第二轮）

- **浅色根层串色**：深色 / 触感都在 `<html>` 定义变量，浅色只写在 `body.studio-shell`，`<html>` 层落回 paba 绿色系。`frontend/src/styles/brand.css` 浅色规则补 `html[data-theme="light"]`，实测三主题 `<html>` 与 `body` 变量逐项一致（已通过）。
- **触感误判**：思考动画只认 `dark` / `light`，触感下跟随系统配色；现把 `tactile` 判为浅底（已查验）。
- **写死颜色**：工作流小地图、工作台 12 个组件的 Tailwind 色板与 `hover:text-white` 改为主题 token；画面上的时间码标签等媒体覆盖层保持固定。工作台可见元素底色反常扫描三主题均为 0（已通过）。
- 前端 `tsc -b`、`npm run lint`、`npm run build` 已通过，`node --test tests/*.test.mjs` 159 项已通过。工作台三主题截图已查验（带图截图）。
- **触感强调字色**：约 88 条规则把填充用的黄色 `--acc` 当文字 / 图标色，米底上不可读；改为 `var(--acc-fg, var(--acc))`，`--acc-fg` 仅触感定义为 `#7a5b00`，深色 / 浅色回落原值、外观不变（实测已通过）。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · 三主题修复：深色模式 `dark:` 变体恢复生效 + 主题验证接口

- **根因**：Tailwind `dark:` 变体定义为 `&:is(.dark *)`，但全应用只在 `<html>` 写 `data-theme`，从不加 `.dark`；`shared/ui/` 基础组件（按钮、输入框、开关、复选框、标签页、下拉菜单等）里的 `dark:` 样式在深色模式下一直不生效。
- **修复**：`frontend/src/index.css` 的变体改为 `&:is([data-theme="dark"] *, .dark *)`，保留局部 `.dark`（聊天输入框自带开关）。构建产物已查验：43 条 `dark:` 规则都编译成了 `[data-theme=dark]` 选择器。
- **验证接口**：新增 `frontend/src/app/themeDebug.ts`，只在开发构建挂 `window.__fengmotionTheme`（`list / get / set / audit`）。`set` 与设置界面走同一条切换路径，等 `data-theme` 真正落地后才返回，未知主题或超时直接报错，不会静默读到旧主题的值。轮询用 `setTimeout`（实测自动化预览里 `requestAnimationFrame` 不触发）。生产包不包含该接口（已查验）。
- **测试**：新增 `frontend/tests/theme-contract.test.mjs`，5 项已通过；前端 `tsc -b`、`npm run lint`、`npm run build` 已通过，`node --test tests/*.test.mjs` 159 项已通过（154 项原有 + 本轮新增 5 项）。
- **实测**：开发预览三主题切换，读数各不相同（dark 背景 `rgb(0,0,0)`、`dark:` 生效；light / tactile 不生效），已通过。基础组件逐页截图验收未执行（首页没有 shadcn 按钮，需要换页面）。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · AI 入口分层与文档同步门禁

建立跨端 AI 协作入口与自动化文档同步校验（决策记录见 [docs/decisions/2026-11-24-agent-doc-sync-workflow.md](docs/decisions/2026-11-24-agent-doc-sync-workflow.md)）：

- 仓库根新增 [AGENTS.md](AGENTS.md) 与 [CLAUDE.md](CLAUDE.md)，`backend/`、`frontend/`、`desktop/` 设立各自子树 `AGENTS.md` / `CLAUDE.md`，统一定义「代码改动 → 项目规划/进度文档落点路由表」、字符预算与 Trivial 豁免口径。
- 新增仓库级决策记录目录 [docs/decisions/](docs/decisions/README.md)。
- 新增零依赖校验脚本 [scripts/verify-docs-sync.mjs](scripts/verify-docs-sync.mjs) 与单元测试 [scripts/verify-docs-sync.test.mjs](scripts/verify-docs-sync.test.mjs)，覆盖入口预算、死链、路径脱敏、`CHANGELOG.md` 唯一置顶 `## 未发布` 校验与按端归属文档同步校验；配套 Git `pre-commit` 钩子、Claude Code `Stop` 钩子（按当前轮 `transcript_path` 精准判定，消除脏工作区误放行与纯问答误拦截，并带 `stop_hook_active` 防循环）、一键启用脚本 [scripts/install-agent-hooks.sh](scripts/install-agent-hooks.sh)，并接入 CI（[.github/workflows/checks.yml](.github/workflows/checks.yml) `docs-contracts`）与 PR 模板。
- 本项为研发流程与文档治理变更，未修改后端/前端/桌面运行时业务代码，未替换本机安装资源。

### 2026-11-24 · 后端连续复核（进行中）

单帧PNG真实解码、素材删除事务保护、损坏场景拒绝与显式历史恢复均已通过隔离测试和真实运行。最近完整构建890项零失败、1跳过，Node30项通过。继续新增后台版本技术核验（文件/媒体规格/轨道/快照），已通过定向回归、待实际成片核验；它明确不等于视觉审片，不启用通用checkExecution或交付通过。没有替换8090的运行JAR，前端设计仍由独立工作负责。

后续已实测技术核验及替换视频失败、版本审阅追加/重放/失效、新版本不继承批准、带独立音轨的镜头预览与提交；最近对应完整构建905项零失败、1跳过。候选元数据彻底丢失后的数据库凭据恢复已补测试，正在下一次组合核验。正式交付签署、可信人工身份与通用视觉审片仍未完成，不能把这些新增接口称作整体交付完成。

本轮补充项目详情内容统计：新增 `GET /api/projects/{id}/content-counts` 聚合当前版本 scenes/compositions、磁盘分镜段数与轨道片段总数，detail 接口按需读文件，list 批量接口保持 0 避免 N+1 IO；`doneScenes` 仍为 0 因版本级审阅无法拆到镜头粒度。新增 `ProjectContentCountsService` + 5 项 HTTP 用例，最新全量打包 **910 项 Java 测试零失败、1 跳过**。尚未实机调接口验证，不替换运行中的 8090 JAR。

### 2026-11-23 · 后端持续补齐（进行中）

本轮按开发、自审、核验后再进入下一项推进：新增源码基线单帧、恢复日志与恢复接口、旧制作/聊天候选隔离、轨道和镜头后台任务、同库单实例保护；实际PNG、真实聊天和旧制作、强杀子进程、后台镜头预览/确认、同库第二实例拒绝均已有验收。还在最终故障注入及接口一致性复核，不作整体完成声明，详见 [持续台账](backend/docs/audits/2026-11-23-backend-completion.md)。本轮未替换8090运行包或桌面安装资源。

最新复核补素材事务回滚不删文件、哈希共用者重新检查、上传和删除目录边界、严格JSON输入、任务完成回执及工作稿读取一致性。最近完整构建885项零失败、1跳过；其后单帧真实PNG解码及导入写锁时点调整已定向通过，待下一次实际运行。以下测试数量保留各轮时点，不作为全项目完成标志。

续轮补齐根目录源码及依赖的完整快照/清单，旧快照范围未知时拒绝危险恢复；真实 Agent 在根目录工程修改标题且不出片，明确渲染 v2 后恢复 v1 内容得到 v3，单帧、热更新、历史只读预览及后台轨道恢复均通过。进一步修复大工程恢复日志容量不一致、上传完成回执后的收尾故障、同号历史覆盖；项目详情和列表接入当前版本真实时长、画布及小数帧率。已补当前时间线/场景读取、视频指纹封面、分镜只读、文档分页与字节预算、归属转移准入、附件流失败清理、旧任务执行基线和取消队列容量。最近隔离全量870项零失败、1跳过，30项Node通过；真实Agent组合及之后确定性组合均通过。预览日志容量与历史保留也已补齐，最后依赖声明及排队拒绝增量继续核验，不将测试数量写成整个后端完成。

### 2026-11-23 · 项目删除准入保护

主要执行入口与物理删除已共用项目准入：创作/出片/旧任务排队起即登记，聊天、同步渲染、预览及工作流写操作持有活动租约；删除期间拒绝新执行。取消运行任务后等线程退出才允许删除，实时预览需先停止；数据库失败释放准入且保留工程，删除同时清理消息幂等记录。新增 12 项回归，隔离全量 `clean package` **759 项零失败、1 项跳过**；新包真实接口验证预览中拒删、停止后可删、删除后不可重启预览，实际渲染/热更新/幂等也通过。本轮未切换 8090；范围及跨进程限制见 [后端记录](backend/docs/audits/2026-11-23-workbench-backend-gaps.md)。以下保留各轮时点。

### 2026-11-23 · 后端缺口首批修复

四条工作台链路曾通过验收，不代表后端整体完成。本轮仅补后端：排队取消立即移除并释放容量，关闭时收尾队列与运行任务，独立取消标记防止吞中断后误提交，已完成任务重放不依赖当前源码目录；历史恢复加入与预览编辑共享的写入锁。显式 draft 的全工程 AI 修改也改为副本执行，锁下复核后应用多文件变更，普通失败回滚。新增 16 项边界测试，最终隔离 `clean package` 共 747 项 Java 测试零失败、1 项跳过；最终构建的真实 DSH Agent 全工程工作稿修改、热更新、明确出片 v2 和重试幂等均通过。当前运行的 8090 未切换到本轮构建。旧制作/普通聊天写入统一、删除的统一在途检查、强杀恢复及服务端工作稿单帧取图仍未完成，详见 [后端缺口与回归证据](backend/docs/audits/2026-11-23-workbench-backend-gaps.md)。

2026-11-23 交付复核：前端 `5173` 返回 HTTP 200，后端 `8090` 健康检查正常，coffee 仍为 v1、`dirty: false`、`operationBusy: false`。当前 `8090` 由另一个 Java 进程提供，原后端 systemd 单元已停止并记录退出码 143；本次未启停现有进程。此前 `/tmp/fm-workbench-delivery.Y9bV9k/` 已清理，历史测试数量属于上次验收结果，本次仅复核服务及工作稿状态，复跑脚本仍在仓库中。

### 2026-11-21 · 工作台源码编辑闭环

本轮四项已实现并逐项验收：[契约](frontend/docs/contracts/workbench-source.md) / [真实验收记录](backend/docs/audits/2026-11-21-workbench-source.md)。实时工作台 AI 请求只修改工作稿，`edited` 结果不登记成片；工作稿状态按源码指纹判定；确认出片使用带版本和源码基线的可查询、幂等后台作业；精准请求携带实际 JSX 原文、文件指纹及位置，在独立副本验证修改范围后写回。旧制作工作流仍保留默认出片行为。

真实 DSH Agent + Remotion 验收已完成：基线 v1 → 手动修改/撤销 → 过期目标拒绝 → 精准 AI 修改且仍为 v1 → 预览热更新 → 明确出片 v2 → 同请求重试仍为 v2。最终视频经 ffprobe 核对为 60 帧；没有改动原 coffee 工程。Java 与实际预览服务的写入互斥也已实测。

最终回归为 **725 项 Java 测试零失败（1 项跳过）、153 项前端测试通过、11 项后端 Node 测试通过，TypeScript / Vite 构建通过**。独立开发后端 `8090` 已更新到验收构建，生产数据的 coffee 场景仍为 v1、工作稿保持 clean。前端代码与构建产物已更新，已有 `5173` Vite 进程继续提供页面；未启动前端 systemd 服务，未更换桌面安装包。构建指纹、备份和部署核对见上述验收记录。

以下 2026-11-20 记录保留各轮当时的状态，不代表本轮仍未接入对应接口。

2026-11-20 实时预览后端增量：已按 [live-preview.md](frontend/docs/contracts/live-preview.md) 实现启动/复用、健康查询和停止，含并发启动去重、三个就绪预览及一个临时启动名额、POST 心跳续期、十分钟空闲回收及后端退出清理。已接桌面资源打包与启动路径；工作台控件、元素拾取和属性面板由前端独立接入。当前开发只覆盖第一、二期的后端配套，不包含第三期源码改写。

本轮验证：隔离目录 `mvn clean package` 共 680 项测试，0 失败、0 错误、1 跳过，其中新增 14 项预览测试。真实 Node 夹具验证启动失败和超时进程树清理；实际预览壳验证共享依赖打包、源码热更新、编译失败保留上次结果及修正恢复。完整 JAR 在独立 SQLite 和 coffee 源码副本上验证 HTTP 启停、复用、健康查询、后端退出清理与源码未修改。桌面壳构建通过；未替换正在运行的后端或安装包，尚未验收工作台画面与 MP4 逐帧一致性。

后续独立审查修复（同日）：取消就绪 PID 与启动句柄强绑定；启动失败由握手流程收尾，回收不抢走失败原因；新预览就绪后才淘汰旧预览，失败保留原有会话；停止等待移出共享锁；HTTP 暂时不响应不杀存活进程；新增关闭码 `live_preview_stopping`，成功/业务错误响应均 `no-store`；共享依赖默认值改为空并按脚本位置定位。已保留前端新增的 `@babel/parser` 检查及父进程消失退出逻辑。

修复后重新验证最新预览脚本：隔离 `clean package` 共 **689 项 Java 测试，0 失败、0 错误、1 跳过**（预览测试现为 23 项）；前端预览/编辑测试 **11 项通过**。真实转发进程 PID 不同仍可启动；强杀转发父进程和完整 Java 服务后预览自动退出；完整 JAR 在 `backend/` 默认路径、独立数据库上通过启动、复用、查询、停止及错误响应不缓存验证。均为 Linux 测试，Windows 强杀后的安装态验收尚未执行。未替换现有运行服务或安装包；复跑入口见 [后端 README](backend/README.md#源码实时预览)。

| 范围 | 已实现 / 已核对 | 仍有边界 |
|---|---|---|
| 自然语言创作 | Agent 改 Remotion 源码、保存快照、渲染并登记版本；对话改工程后可触发渲染 | 依赖已配置的引擎与模型，生成质量需审片 |
| 对话过程 | 阶段正文、工具与推理记录、SSE、后台回复收集与持久化；协议与编排已拆分 | 阶段说明的内容和节奏仍受模型行为影响 |
| 创作任务 | 异步请求、任务身份与会话关联、进度回读、取消及中断状态；轨道恢复和镜头操作另有后台接口 | 旧 `task` 与源码 `creation` 各有生命周期；客户端需主动接入新后台接口 |
| Skill 预设 | JSON 映射生成、节点动作校验、条件输入、草稿编辑与启用、落地项目指引 | 校验不能证明全部自然语言建议正确，仍需人工审阅 |
| 工作流 | 定义/版本/运行数据经本地文档服务保存；关联项目后制作节点调用真实创作 | 其他节点的自动执行能力不同，不等同于通用任意节点执行引擎 |
| 源码与版本 | 渲染使用独立源码快照；历史恢复校验指纹并新增版本 | 无快照的旧视频不能恢复工程；外部资源与共享依赖不全在快照内 |
| 视频轨道 | 两类渲染出口写独立清单；按视频路径、视频 SHA-256 和源码指纹核对；可靠历史版本可补建 | 超限/采集不全回退成片轨；不能从无来源的 MP4 还原元素 |
| 工作台反馈 | 成片播放、片段定位、时间范围与画面区域引用、版本查看 | 当前桌面 UI 尚未接入元素拾取与属性面板 |
| 可视化编辑 | 实时预览读取源码属性、写回/撤销；后端校验精准 JSX 目标；工作稿状态、AI 只改稿与确认出片均已接线 | 精准范围为源码 JSX；跨组件/导入修改需扩大范围；安装态及多平台仍需验收 |
| 桌面交付 | 本机 Linux 桌面已更新轨道修复并完成实测 | 尚不能据此宣称其他机器或所有平台验证完成 |

## 2026-11-19 → 2026-11-20 已完成

### 后端目录与职责整理

- `workflow` 保留需求、纠正和工作稿；创作编排迁入 `creation`；产物与渲染归入 `artifact` / `render`。
- 合并 8 处单实现 `store/impl` 层；项目配置、互斥、指纹、快照与状态归入 `project`。
- 对话拆出 SSE 写入、回复监听、事务保存与耗时统计；DSH 拆出 RPC、逐轮事件与读取循环。
- 工程渲染与版本提交、素材导入、创作参考检索进一步按职责分离。
- 模块路径与依赖无环检查已加入；原有 API 与数据库结构保持兼容。

当前入口规模：`ChatStreamService` 502 行、`DshSdkSession` 194 行、`ProjectCreationService` 448 行、`AssetService` 274 行、`CreateAgentRunner` 392 行。行数用于帮助定位职责，不作为性能或质量指标。

### 通用轨道修复与桌面验证

**根因：** 工作台此前读取项目根目录的一份 `sequences.json`，而不同渲染出口未统一生成它，也没有绑定历史视频版本。

现实现：实际渲染帧采集 → 结构校验 → 保存视频旁的隐藏轨道文件 → 前端按正在播放的视频读取；切换预览时清除旧轨道。源码渲染、内置场景渲染及可靠历史恢复共用该约定。后端专用错误码被客户端归一化导致恢复未触发的问题，也已修正并加入回归。

本机验收记录：

- coffee：900 帧 / 30 fps / 30 秒；恢复出五段连续片段，边界为 0、3、11、19、26.333、30 秒。
- 点击第三段，视频定位到 11 秒，显示 11–19 秒范围及“引用给 AI”；重新进入读取已保存清单。
- 恢复前后视频文件 SHA-256 一致，`project_scenes` 与 `project_scene_versions` 记录一致。
- 独立样例覆盖嵌套、条件序列与实际 MP4 渲染；源码工程和内置场景的后端出片接口均验证自动保存轨道。
- 轨道修复的前后端及 Remotion 资源已更新至本机桌面安装；这不是一次 GitHub Release 发布。

截图见 [README 主图](docs/assets/screenshots/workbench-coffee.png)，来源说明见 [截图记录](docs/assets/screenshots/README.md)。

### 本轮后端查询优化

轨道恢复原本调用 `listVersions()`，加载和解析项目全部历史 `film_json` 后再查找产物。现增加 `findLatestVersionByArtifact(projectId, artifactPath)`，以项目和精确产物路径过滤，按版本降序 `LIMIT 1`。

- 保留恢复产生多个版本共用同一视频时“取最新匹配版本”的行为。
- 不跨项目查找，不返回其他视频快照；空路径和未找到返回空。
- 避免无关历史 JSON 的读取与反序列化；本轮没有宣称 SQL 扫描复杂度或延迟的量化提升。
- 不更改数据库表或公开 HTTP 接口。该项是本轮源码改动，尚未替换桌面已安装 JAR。

### 工程版本的元素声明与文字写回

- 新增按版本读取和[文字写回接口](frontend/docs/contracts/scene-edit-metadata.md)，在源码快照中校验 `src/editable-elements.json`，首版支持稳定 ID 与 `text` 属性。
- 独立两版样例通过 HTTP 和 SQLite 集成测试：各自返回本版标题，读取不会改工作稿或写版本；缺声明、旧来源、指纹不符及无效声明均不提供字段。
- 写回从隔离快照渲染；成功后同步更新工作区的声明文件，提交新快照、视频、轨道和 `element_edit` 版本，后续普通渲染沿用新文字。工作稿或版本冲突时不提交；渲染失败不推进版本，提交失败恢复本次写入的文字，旧快照与旧视频不变。
- 9 项 MockMvc + SQLite 写回用例通过，覆盖再次渲染、在途工作稿变化及提交冲突回滚。测试使用渲染器替身，尚未验收真实 Remotion 样片；未改前端实现或替换桌面资源。
- 独立服务上的 coffee v1 副本返回 `preview_only / manifest_missing`，MP4 接口仍返回 200，副本没有新增版本。未改原工程或安装包。

### 可替换镜头后端样例

- 独立样例固定两段镜头和一条可听配音，只把首段柱状图替换为排名卡片。4 秒局部预览实际渲染 120 帧，7 秒成片逐帧核对时序；片尾 90 帧解码像素一致，330 个音频包的内容与时间戳一致。
- 编译失败、越权修改和过期提交均被拒绝。单次本机实测目标镜头编译及渲染 7.46 秒，成片拼接 42 毫秒；不是普遍性能承诺。仅用预置组件验证，未接真实 Agent、桌面或首次创作链路。[复跑与边界](backend/docs/audits/shot-replacement-pilot.md)

### 首次创作镜头装配试点

- 现有异步创作作业可显式选择 `shot-timeline-v1`。仅开放给尚未出片的项目；Agent 的交付指令改为独立镜头组件、镜头清单和可选旁白，后端校验帧长和素材、生成总装、登记版本与稳定镜头 ID。旧项目及默认创作不变。[接口契约](backend/docs/shot-timeline.md)
- 隔离服务用预置源码实渲染并登记 210 帧、7 秒的有声 v1，轨道清单丢失后能恢复原镜头 ID 与时序；非法入口及已出片项目的新试点请求不推进版本。异步分流和重试用自动化测试验证，未调用真实模型。后端打包成功，Java 659 项通过、1 项跳过，Node 11 项通过。
- 这是全片装配入口，不是已开放的单镜头草稿/确认 API；后续需验证真实 Agent 首次出片，再接版本化镜头替换。未改前端、正式数据库或桌面安装。

### 镜头候选稿闭环

- 新增 `POST .../shot-candidates`：绑定当前场景版本、源码指纹、镜头 ID 和请求 ID，在 `.fengmotion/shot-candidates/` 隔离目录生成候选组件和局部预览；预览不会写工作区、轨道或数据库版本。
- 新增预览读取、显式 `commit` 和 `DELETE` 放弃接口。确认时重新从版本快照装配并渲染完整成片，通过工作区指纹和候选源码哈希复核后，才写回镜头组件、配置、源码快照、视频、轨道和 `shot_edit` 新版本。
- 重复请求复用候选，重复确认不重复推进版本；版本过期、源码变化、渲染失败和提交失败均拒绝或回滚，失败后候选可重试。新增 6 项 HTTP 集成用例，连同元素编辑和声明接口定向回归共 30 项通过。
- 只支持 `shot-timeline-v1` 硬切镜头；不迁移旧工程，不把预览当成已生效版本，也不宣称这是不受信 Agent 代码沙箱。前端暂不接入，桌面安装包未替换。

本轮最终验证：后端 `mvn clean package` 为 **666** 项 Java 测试，0 失败、0 错误、1 跳过；候选稿、元素声明和文字写回定向 HTTP 测试 30 项通过；镜头装配 Node 单元测试 4 项通过。验证使用隔离 SQLite、临时项目目录和渲染器替身，没有写入用户项目或正式数据库。

## 验证记录

| 检查 | 结果 | 范围与时间 |
|---|---|---|
| 后端 `mvn clean package` | 623 项，0 失败 / 0 错误，1 跳过 | 2026-11-20 轨道修复轮次，含此前目录重构 |
| 前端 `node --test tests/*.test.mjs` | 121 项通过 | 2026-11-20 轨道修复轮次；须在 `frontend/` 中执行 |
| Node 桥接与轨道测试 | 7 项通过 | `backend/src/test/*.test.mjs`，轨道修复轮次 |
| TypeScript + Vite 构建 | 通过 | 轨道修复轮次；存在产物体积与依赖指令提示 |
| 桌面实测 | 通过上述 coffee 与真实渲染操作 | 本机 Linux 安装态，非全平台结论 |
| 本轮查询优化定向测试 | 15 项通过 | `ProjectSceneSnapshotTest`、`ProjectTimelineServiceTest`、`ModuleLayoutTest` |
| 后端体系核对全量回归 | 625 项，0 失败 / 0 错误，1 跳过；Node 7 项通过 | 2026-11-20 后续体系梳理，包含查询优化；执行 `mvn test`，未打包或更新桌面 |
| 元素声明接口全量回归 | 635 项，0 失败 / 0 错误，1 跳过；Node 7 项通过 | 2026-11-20，含 10 项新接口用例及独立服务的 coffee 兼容检查；未更新桌面 |
| 元素声明及文字写回全量打包 | Java 649 项，0 失败 / 0 错误 / 1 跳过；Node 7 项通过 | 隔离目录 `mvn clean package`；写回用例使用渲染器替身，未更新桌面 |

以上计数是对应轮次的记录，不代表其他并行工作区改动已经重新全量验收。历史阶段数字保留在各阶段文档中，不累计为本轮测试数。

### 后端体系梳理

新增 [后端体系地图](backend/SYSTEM_MAP.md) 与 [后端开发指南](backend/DEVELOPMENT.md)，梳理模块、六条执行链、接口族、25 张表、项目文件、内存状态和外部运行时，并为功能/优化/文档/测试开发列出入口和验证矩阵。

本轮重新跑过当前后端 625 项 Java 测试（真实 provider 可选项跳过）及 7 项 Node 测试；记录见 [体系核对基线](backend/docs/audits/2026-11-20-system-baseline.md)。只更新文档和测试事实，没有修改业务行为或部署安装包。项目活动检查、能力声明、路径规则、后台任务恢复等差异列为后续专项任务。

## 下一步优先级

1. **真实 Agent 镜头候选**：让 Agent 交付符合镜头组件契约的候选源码，并在受控测试项目走完预览、确认和失败重试。
2. **实时编辑扩展**：继续验证复杂工程、循环实例、动态几何和跨组件修改；已有工作稿/精准目标/确认出片不再依赖元素声明文件。
3. **长任务统一处理**：轨道恢复、镜头预览和完整提交后台化，明确去重、取消、重启中断与重试语义。
4. **产物生命周期和诊断**：统一视频、轨道、封面、源码快照的路径与提交/清理规则，让失败可追踪。
5. **部署与发布一致性**：对齐前端、后端和运行时版本；补干净环境和多平台验收。

各项验收标准见 [ROADMAP.md](ROADMAP.md)。实时工作台已连接源码编辑闭环，旧声明接口继续保留兼容用途；当前安装包部署范围以各轮交付记录为准。

## 文档维护

- 项目整体进度以本页为入口；[前端进度](frontend/docs/dev/开发进度.md) 和 [后端状态](backend/docs/当前实现状态.md) 记录各自范围并链接本页。
- 每轮区分：已实现、已测试、已部署、已发布；需要更新的未发布变更记入 [CHANGELOG.md](CHANGELOG.md)。
- 旧记录保留日期和上下文，不用旧阶段“全是演示”“Agent 未接入”覆盖当前实现，也不把计划写成承诺。
