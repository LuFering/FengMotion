# 契约 · 工程源码实时预览

状态：第一、二期后端接口已实现（2026-11-20）；第三期写回源码由前端预览服务实现（见文末）。前端预览壳位于 `frontend/live-preview/`，Java 按本文协议管理进程；工作台交互验收与后端进程验收分别记录。

## 目的

工作台不再只播放渲染好的 MP4，而是在隔离的预览窗口里实时运行项目的 Remotion 源码：画面里的文字、图形是真实页面元素，可以点选、读属性；AI 改了源码，画面热更新，不必等整片渲染。出片仍走现有工程渲染，生成新版本。

### 2026-12-28 自动代理与手动预渲染

工作台默认开启自动代理。用户可在播控栏对当前工作台会话关闭或重启，失败后可重试。接口根路径为 `/api/projects/{projectId}/preview-render`。

- `GET` 查询当前工作稿缓存或在途任务，状态为 `idle / rendering / ready / cancelled / failed`。前端只接受项目和 `sourceHash` 均匹配的结果。`GET /video/{fileName}` 支持 HTTP Range。
- 原有无参数 `POST` 和 `DELETE` 保留手动启动、取消能力。后台使用 `POST ?background=true&sourceHash=…&requestId=…`。可选的预期指纹必须与提交时相同，过期返回 409 `source_changed`。主任务进行中只有预热请求可能收到 409 `project_busy`。工作台退让后重新核对。
- `DELETE ?background=true&requestId=…` 只撤销匹配的后台请求。服务端保留最近 512 个取消身份，处理取消先于启动到达的情况。后台在主任务入队或取得写权时收到中断，外部文件变动由间隔一秒的指纹复核及提交前校验兜底。
- 缓存放在 `.fengmotion/preview-renders/<hash16>.mp4`，最多三份。缓存键包含编码方案版本和源码指纹。预览不创建版本，不计入工作稿指纹。H.264 预览优先半尺寸，约半秒一个关键帧，MP4 索引前置。
- 已核对当前版本、`dirty=false`、`renderedSourceHash=sourceHash` 且成片未过期时直接使用正式 MP4。其他工作稿在实时画面可用、无错误且空闲 1.7 秒后先查询，再按需提交并每 700 毫秒轮询。切换项目、重载、写回、预览临时编辑、开始主任务或退出时撤销自己提交的在途任务。迟到响应不改变新一轮状态。

默认实时预览用于**当前工作稿**；另提供版本快照的只读实时预览，接口见 [backend-source-tools.md](backend-source-tools.md)。版本对比、时间线缩略图与导出仍使用登记的MP4。普通源码和 `shot-timeline-v1` 均支持，后者的装配入口在内存生成。

## 分工

- 工作台在制作中对连续 2.5 秒的编译或运行错误显示轻提示，可悬停查看摘要。空闲时显示报错和「交给 AI 修复」，首版尚无成片也适用。`build-error` 的空消息清除编译错误，`ready` 清除编译和运行错误。恢复或切换项目后不保留旧的延迟提示。

2026-12-26 起，`tracks.sequences[].sampleKey` 可选。离屏采集通过 `track-samples` 发送以此为键的 `samples`。键来自可见祖先、片段类型、名称、绝对起止和同名序号，仅用于当前预览。每项包含同层绘制顺序 `order`，可选透明 PNG `image`、音频解码结果 `audio`（秒数、峰值与 RMS）和单媒体标记 `singleMedia`。预览重载清除样本，旧壳没有这些字段时仍显示名称和时段。样本不写入工程、成片清单或修改请求。

每轮最多为 160 个片段登记样本，每个可读取的画面片段取一张代表帧，最多解码 8 个不同的音频源。密集 SVG 画面按至少四帧间隔估计元素可见性，已登记序列仍使用声明窗口。仅同源项目公开素材、原速且无起始偏移的音频尝试解码。成片混音独立显示。切回同版成片时，样本只按已核对的工程、源码指纹、名称、类型和时段匹配，存在歧义则保留原清单。

### 2026-12-28 工作台与预览壳

- `layers.items` 仅描述时间线创作对象。采样按源码位置合并装饰节点，保留标题、字幕、真实媒体和模块。可选 `prominence` 用于折叠类别点选，不代表 CSS 层级。点选仍上报最内层节点及其完整 `chain`。
- `select.element.overlap` 可选，按点击位置的浏览器命中顺序提供 `items`、选中下标 `index` 和本次点选标识 `token`。`select-overlap` 回传标识和下标，预览壳只在原帧、节点仍存在时重新检查源码并切换目标。`select-level` 只切换组件路径。
- 暂停时打开列表，工作台发送 `frame-depth`，携带 `requestId`、`frame` 和可见轨道的源码位置 `sources`。同名响应在 `depths` 中返回采样到的前后关系，1 表示采样点处未被遮挡。无交叠的对象可以同级，未命中、同源实例互相交错或旧壳不支持时不标序。结果只用于本次展示，不写入清单。

- `preferences` 同步 `muted` 和 `repeat`。开始代理播放或擦洗时，`proxy {active:true,requestId}` 令 Player 暂停并静音，同时挂起离屏采样。视频收到同一请求的 `proxy-paused` 才能按偏好出声。视频无法播放或握手失败则回到实时播放。当前实时播放途中缓存就绪不会自动抢走播放权。
- 视频覆盖画面但不拦截指针。探针在按下时发出 `proxy-interact`。工作台先暂停视频，用实时帧率四舍五入时间并限制在有效帧内。发出带 `requestId` 的 `seek` 后保留视频末帧。预览壳跨两次动画帧检查 Player 已停在目标帧，回传 `frame-presented {requestId,frame}`。仅匹配本轮的回执可提前揭开画面，120 毫秒超时也会交还画面。`proxy {active:false,requestId}` 让探针完成待处理的单击或拖框。普通 `seek` 不要求回执。
- `PlaybackClock` 只由当前播放器推进。代理播放期间仍使用实时采集的多轨和区间，循环右端不含。拖动标尺时定位视频，松手后回切。点击轨道片段或发起批注可直接暂停并定位。
- `tracks.sequences[].src` 是可选的源码位置。时间线选中元素或可定位序列时发送 `select-src`，包括位置和帧号。响应 `select.fromTimeline` 为真时联动高亮并提供即时调整，焦点留在时间线。没有源码位置的片段仍可定位时间。
- 点选按画面叠放顺序跳过透明布局和音频容器。单击空白取消选择，拖框才发 `region`。其中 `rect` 相对实际画面归一化，`frame` 是帧号，`client` 是指针位置。可选 `box` 为 iframe 视口内的像素矩形，包含画幅留白偏移，旧壳缺失时按 iframe 尺寸近似还原。播放、换帧会清除选区。
- `shortcut` 转发非输入态下的剪辑快捷键，包含 `key`、`code`、`ctrlKey`、`metaKey`、`shiftKey` 和 `repeat`。宿主校验消息来源、焦点和允许的键位，再交给页面快捷键处理。撤销命令回到实时编辑栈。
- 播放时挂起离屏采样，位置消息不触发组件树扫描。暂停时按最多 120 个采样帧渐进补齐元素轨。可选 `layers.partial` 为真时只展示阶段性结果，完成后再核对变更。极短元素可能漏采。复杂画面、画布或解码失败时，`capture-result` 可返回 `requiresSourceFrame: true`，宿主按原请求帧号调用工程精确取帧。
- 预览服务的 `/public/` 素材支持 `HEAD` 并返回 `ETag` 和 `Last-Modified`。仅复用同源素材的峰值，按验证标识检查会话缓存，最多保留 8 项。该缓存不参与工程身份校验。

轨道消息 `tracks.sequences` 的 `from` 和 `duration` 使用整片绝对帧与可见帧数，区间左闭右开。祖先的 `trimBefore` 参与子内容定位，祖先的显示窗口约束子片段。`parent` 指向最近参与时间线展示的父序列，跳过布局容器。工作台无需再次累加父级偏移。采集时用声明时长与祖先窗口求交，未声明时长则沿用窗口尾部。内部采集字段不加入消息协议。工作台与成片共用同名场景的祖先路径规则，名称最多 80 个 UTF-16 码元。预览运行时登记 ID 会随重新挂载变化，不能直接用作跨挂载的修改依据。

| 部分 | 负责 | 位置 |
|---|---|---|
| 预览服务脚本（打包、热更新、静态文件、源码位置标注） | 前端 | `frontend/live-preview/server.mjs` |
| 构建事件、补发刷新与断线计时 | 前端 | `frontend/live-preview/preview-events.mjs` |
| 预览窗口里的运行壳与探针（播放、命中、属性、轨道） | 前端 | `frontend/live-preview/harness/` |
| 工作台实时画面、点选与属性小窗 | 前端 | `frontend/src/features/workbench/` |
| 预览进程的启动、复用、回收与接口 | 后端 | 本文「后端接口」 |
| 打包进桌面安装包 | 后端 / 桌面 | `resources/live-preview/` |

## 预览服务脚本

后端用与渲染相同的 Node 可执行文件启动（`fengmotion.remotion.node`）：

```bash
node <live-preview-dir>/server.mjs \
  --project <项目根目录> \
  --entry <film.config.json 的 entry，相对项目根目录> \
  --composition <film.config.json 的 compositionId> \
  --node-modules <渲染用的共享 node_modules，即 fengmotion.remotion.node-modules> \
  --host 127.0.0.1 --port 0
```

- `--port 0` 由系统分配空闲端口。只监听 `127.0.0.1`。
- 依赖（`esbuild`、`@babel/core`、`@babel/parser`、`remotion`、`@remotion/player`、`react`、`react-dom`）全部从 `--node-modules` 解析，与出片使用同一份 Remotion 与 React。打包态的 `resources/remotion/node_modules` 需包含上述依赖。
- 脚本不写项目目录，打包结果只在内存里；监听项目 `src/` 与 `public/` 的变化自动重建。
- 镜头装配使用后端指定的共享 `shot-assembly.mjs`，`film.config.json` 变化会重建；不会把生成入口保存进工程。
- 历史预览传入 `--read-only true`，写回和撤销接口返回 `preview_read_only`。常规预览编辑和撤销必须经过共享源码锁及恢复日志检查。
- **就绪信号**：标准输出的第一行是一条 JSON：

  ```json
  {"event":"ready","url":"http://127.0.0.1:43127/","pid":12345}
  ```

  启动失败时输出 `{"event":"failed","code":"...","message":"..."}` 并以非零码退出。`code` 取值：`entry_missing`（入口不存在）、`dependency_missing`（`--node-modules` 里缺依赖）、`listen_failed`。之后的输出都是日志，后端写进日志文件即可，不要解析。
- 源码有编译错误时进程**不退出**，继续提供上一次成功的结果，错误通过预览窗口告诉前端。
- 首次编译失败时也加载独立的事件脚本。页面通过 `/events` 接收 `hello` 的构建版本和错误，修复后首个有效构建也触发刷新。握手时版本已变化会补刷新。重载前保存当前帧，重载后停在该帧。
- 事件流出错后由浏览器重连。5 秒内恢复且版本相同时保留画面，持续失败则通知工作台 `disconnected`。已挂载的实时画面在首次加载或重载等待 30 秒仍未就绪时，进入同一恢复流程。编译、规格读取或运行时错误单独报告。有成片时可回看，也可从工作台重启预览。
- 工作台以 `loop` 消息发送秒数区间 `span: {start, end}`（左闭右开），清除时传 `null`。播放器按实际帧率转换为闭区间并限制到合成范围。
- 收到 `SIGTERM` 后关闭服务与构建上下文。后端等待预览进程及其子进程退出。
- **登记与容错（2026-11-26）**：外壳登记 `<Composition>` 时按内容比较 `defaultProps`（`harness/registry.ts` 的 `samePropsValue`），工程里每次渲染新建的 `{}` 不会触发重复登记；工程代码外有错误边界，出错只在画面内报告，不卸载整页；元素采样出错时上报空结果并结束采集。前端在已有成片、实时预览未就绪或出错时先播放成片，画面下方提示「实时预览出错 · 正在播放成片」与「交给 AI 修复」，实时就绪后自动切回。
- `pid` 为脚本报告的 Node PID，用于诊断，不要求等于 Java 创建的进程句柄（可经过 Node 版本管理器转发）。地址仍须为有效的 `http://127.0.0.1:<port>/`，且就绪时 HTTP 能响应。
- 脚本每 5 秒检查父进程，父进程消失后自行清理并退出，覆盖后端被强杀、不能执行关闭钩子的情况。

## 后端接口

### 启动或复用

`POST /api/projects/{projectId}/live-preview`，无请求体。

- 项目已有在运行的预览进程：直接返回，并刷新它的空闲计时。
- 否则读取项目根目录的 `film.config.json`（`entry`、`compositionId`），启动脚本，等待就绪信号（建议最长 60 秒）。

成功 `200`：

```json
{
  "projectId": "...",
  "status": "ready",
  "url": "http://127.0.0.1:43127/",
  "compositionId": "CoffeeCaffeine",
  "startedAt": "2026-11-20T10:00:00Z"
}
```

| HTTP | `error.code` | 含义 |
|---|---|---|
| 404 | `not_found` | 项目不存在 |
| 422 | `live_preview_unavailable` | 项目没有源码工程（缺 `film.config.json` 或入口），或脚本报 `entry_missing` / `dependency_missing`；`message` 说明原因 |
| 503 | `live_preview_start_timeout` | 等不到就绪信号；进程已被清理 |
| 503 | `live_preview_stopping` | 后端正在关闭，不再接受新启动；稍后重试 |
| 409 | `source_recovery_required` | 工作稿有未收尾写入，须先核对恢复；历史快照预览不修改工作稿 |

Agent 正在改这个项目时也允许预览：用户正需要看着画面跟着改动更新。

### 查询

`GET /api/projects/{projectId}/live-preview` → `200`，`status` 为 `ready` 或 `stopped`（`stopped` 时 `url` 为 `null`）。不启动进程。

三个接口的成功及业务错误响应均返回 `Cache-Control: no-store`。查询不延长空闲计时；就绪进程还会检查其 HTTP 页面是否能响应。HTTP 暂时无响应不会停掉仍存活的进程，沿用上次就绪状态；进程退出、显式停止或闲置回收才变为 `stopped`。启动尚未完成时查询返回 `stopped`，以启动请求最终结果为准。停止状态的 `compositionId`、`startedAt` 也为 `null`。缺少项目时三个接口均返回 `404 not_found`。

### 停止

`DELETE /api/projects/{projectId}/live-preview` → `204`。没有在运行的进程也返回 `204`。

### 生命周期

- 每个项目复用同一启动请求；稳定状态最多 3 个就绪预览。全局一次只启动一个新进程，切换时允许临时第四个：新进程就绪后才淘汰最近 POST 时间最早的旧预览，启动失败保留旧预览。其他新项目启动排队等待，共用 60 秒启动期限；同项目请求合并等待。
- 前端在工作台可见期间每 2 分钟重新 `POST` 一次作为心跳；距上次 `POST` 超过 10 分钟的进程由后端停止。
- 后端退出时停止全部预览进程。进程意外退出时记日志，下次 `POST` 重新启动。
- 同项目并发启动共用一次握手；启动等待期间允许查询和停止。停止、启动失败、超时与回收均清理 Node 及其子进程。项目物理删除后，下一次回收也会停止对应预览。
- 启动中的进程由启动请求解析最终信号或超时，不因回收扫描发现进程退出而丢失 `dependency_missing` 等失败原因。进程停止等待在共享状态锁外执行，其他项目的查询/心跳不等待它结束。
- 回收任务每 30 秒检查一次。此进程表只在当前后端实例内有效；重启后首次 `POST` 重新启动预览。

### 配置与运行记录

| 配置 | 默认值 / 用途 |
|---|---|
| `fengmotion.live-preview.project-dir` / `FENGMOTION_LIVE_PREVIEW_DIR` | 含 `server.mjs` 的目录；留空时定位开发目录或 Remotion 同级 `live-preview/` |
| `fengmotion.live-preview.start-timeout-seconds` | 60 秒 |
| `fengmotion.live-preview.idle-timeout-seconds` | 600 秒 |
| `fengmotion.remotion.node` | 与出片相同的 Node 可执行文件 |
| `fengmotion.remotion.node-modules` | 与出片相同的共享依赖目录；显式配置无效时直接报错，不换用另一套依赖 |

默认依赖配置为空，开发态从预览脚本所在的 `frontend/` 定位 `node_modules/`，可直接在 `backend/` 启动。显式环境变量/命令行配置仍优先并校验；桌面端继续传绝对路径。

每次启动的 stdout/stderr 保存在 `${fengmotion.data-dir}/logs/live-preview/<启动UUID>.*.log`，只将 stdout 首行解释为协议，后续日志不解析。各路异步读取，单文件默认保留前8MiB（`fengmotion.live-preview.max-log-bytes`，有效范围16KiB–64MiB），达到上限继续读取并丢弃，避免堵住子进程；尾部可能不在日志中。启动和结束时清理非活动历史日志：最多40个文件、合计128MiB、最长7天；活动文件与非预览日志不清理。此为容量管理，不是敏感内容脱敏保证。

当前支持 `film.config.json` 中有真实相对 `entry` 和 `compositionId` 的源码工程。入口越出项目（包括外指符号链接）会拒绝；`shot-timeline-v1` 只有后端生成入口，当前预览壳尚不接收此装配格式，返回 `422 live_preview_unavailable`。实时预览不创建版本、快照、渲染产物或源码声明，也不获取创作互斥锁。

桌面启动器传入资源目录和共享依赖绝对路径；资源准备脚本将预览壳复制到 `resources/live-preview/`，并显式包含 `@remotion/player`、`esbuild`、`@babel/core`、React 与 ReactDOM。该脚本实际使用 esbuild，无需为此安装 Vite。

Java 的职责是本机进程管理和入口校验。预览页面的来源隔离、消息来源验证及 Electron 权限仍由前端/桌面壳负责；不同端口本身不能保证项目代码无法请求其他本机 HTTP 服务。

## 第三期 · 写回源码（前端预览服务实现，后端无需改动）

自己改属性写回源码由预览服务自己完成，不经过 Java 后端：预览服务本来就持有项目目录、负责打包与热更新，
写回后它立刻重建，预览窗口刷新并停回原帧、选回原元素。后端只需按上文管理进程，不需要新接口。

接口只给预览页自己用（`/api/*`，同源 + 令牌）：

- 令牌：进程启动时随机生成，只嵌在预览页 HTML 里（`window.__fmToken`）；请求头 `x-fm-token` 必须一致，`Origin` 必须是预览服务自己。预览服务不发任何跨域许可，其他网页即使嵌入预览页也读不到令牌。
- `POST /api/inspect` `{ srcs: ["src/Coffee.tsx:170:5", …] }` → 每个位置的元素在源码里写死了什么：字面量（字符串 / 数字 / 布尔）、style 对象各项、元素里的纯文字；可解析同文件静态常量及其对象成员。其他表达式保留代码并在界面显示只读。附带该文件指纹。
- `POST /api/edit` `{ src, path, value, expect, expectCode?, fileHash? }` → 只替换当前 JSX 使用处的值，保留共享常量与其他引用。`path` 为 `['text']`（属性）、`['style','fontSize']`（style 对象一项）或 `['#children']`（元素里的文字）；`expect` 是读到的原值，style 新增一项时传 `null`；把表达式换成固定值时传 `expectCode`（原表达式代码，必须一字不差）。文件指纹或原值对不上返回 `409 source_changed`；计算出来的值返回 `422 not_static`。改动用文本替换完成，缩进、引号、注释保持原样；写入为原子替换。
- `POST /api/undo` → 撤销上一处写回；文件在这之后被别处改过则拒绝（`409`）并清空撤销栈。
- `POST /api/state` → `{ edits }`，本次预览进程里可撤销的修改数。

写回、撤销排队执行。只改项目自己的源码（不进 `node_modules`、不出项目目录）。写回只改工作稿，不创建版本；用户在工作台点「出片」时走现有工程渲染生成新版本。实现见 `frontend/live-preview/source-edit.mjs` 与 `server.mjs`，测试见 `frontend/tests/live-edit.test.mjs`。

2026-11-21：工作稿状态、AI 精准目标与确认出片新增 [workbench-source.md](workbench-source.md)。手动写回/撤销与 Java 精准写回共用短期源码锁；工作台出片改走带基线的后台作业。预览进程的撤销步数不再代表工作稿与成片是否一致。

## 2026-11-28 原生影片页面与取帧

原生Canvas/DOM/GSAP页面由kit v2 NativeFilm置于隔离iframe中，帧由Composition时间驱动。实时服务仅`/public/`的有效普通静态文件允许跨源读取（ACAO `*`，含Range）；预览页、bundle与源码写回API不开放，API仍校验来源和令牌。

实时壳检测主Player中的`data-fengmotion-native-film`后，不再运行隐藏的LayerSampler/Thumbnail：它无法读取opaque页内部元素，却会重复初始化整份原生影片。返回空的元素采样结果结束等待，真实Composition的Sequence/音频轨道继续保留。原生内部元素不伪造为可直接编辑图层；帧、区域和时间段引用仍可用。

iframe画面不能通过父页面SVG/foreignObject克隆伪装截图：实时壳检测`iframe[data-fengmotion-native-film]`时返回`requiresSourceFrame:true`。工作台调用既有`POST /projects/{id}/source/frame`，使用GET source/state取得的版本/源码指纹及准确帧号，响应后再读状态核对；指纹变化、任务开始或返回身份不一致时拒绝引用。返回PNG直接用于修改截图。取帧期间切换项目/画面时不挂旧结果。不创建制作任务、不提交新版本。

本轮原生运行时的完整制片验证尚在进行，不能以组件存在或取帧接口通过推断三套源技能已完整验收。
