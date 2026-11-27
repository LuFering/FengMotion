# 契约 · 技能直接驱动创作（第九轮 L2，2026-11-27，已实现）

导入的 skill 包里每个 `SKILL.md` 都是一个「技能」：导入即可用，可在主创作流里指定、自动匹配或沿用。包的导入与静态清点见 [skill-package.md](skill-package.md)；本页只管「技能怎么进入创作」。

## 1. 导入即可用

- `POST /api/skill-packages/import` 成功后，包内每个 `SKILL.md` 立即出现在技能清单里，默认启用，不必先跑映射或生成视频类型。
- `GET /api/skills`：可用技能清单，数组元素 `{id, packageId, source, commitSha, name, description, skillPath, slug, enabled, fileCount, builtin}`。`id` 为 `<packageId>.<短哈希>`，跨重启稳定。`builtin`（第九轮 N-SK-FLOW）为 `true` 的是随应用分发的内置技能，见 §9。
- `PUT /api/skills/{id}/enabled`，请求体 `{enabled: boolean}`：启用 / 停用。停用的技能不进清单、不参与自动匹配。
- 前端导入面板在成功后提示「已加入 N 个技能」。

## 2. 原文保真（只读副本）

- 本轮用到的技能，原文整目录（`references/`、`template/`、`scripts/`）复制到工作副本 `.fengmotion/skills/<目录>/`，只读；不进源码指纹，不写回项目。
- 后端不执行包内任何脚本。技能与本项目假设不同之处由指引「按技能做时的约定（通用 skill 适配）」翻译（截帧、样图、渲染命令改用本项目的做法），其余照原文。
- 原文已不在磁盘上的技能本轮不列出（记 WARN），不报错。

## 3. 请求里的技能选择

创作请求（`POST /projects/{pid}/creation-jobs`、对话流消息、工作台修改）新增可选字段 `skill`：

| 取值 | 含义 |
|---|---|
| 不带 | 沿用：项目此前选用过技能则**沿用**（`kept`）；此前明确选了「不用」则继续不用；否则把启用的技能清单交给 Agent 自行匹配（`auto`） |
| `auto` | （第九轮 F1 起）用户显式选「自动」：**不沿用**旧技能，把清单交给 Agent 重新匹配；Agent 没选中任何技能时清掉项目的沿用记录 |
| `none` | 本轮不用技能，并记为项目选择 |
| 技能 `id` | 指定（`forced`）；该技能已停用或不存在时按自动处理（记 INFO） |

- 项目选择存于 `.fengmotion/skill-choice.json`。
- 前端：三处输入框（首页、对话页、工作台右栏）挂同一个技能控件，选项为「自动 / 各技能 / 不用技能」。选择**按会话**记在内存里；首页选的技能在建好会话后转给新会话（`moveSkillChoice(HOME_KEY, sessionId)`）。「自动」不往请求体带 `skill` 字段。
- 创作指纹：带 `skill` 时参与指纹（换技能是另一份请求）；不带时与旧指纹一致。

### 3.1 项目当前沿用的技能（第九轮 F1）

`GET /api/projects/{projectId}/skill-choice` → `{ "skillId": string | null, "name": string | null }`（只读；项目不存在 404）。

| `skillId` | 含义 |
|---|---|
| 技能 id | 项目沿用该技能（与请求不带 `skill` 时后端的 `kept` 判定一致） |
| `none` | 项目此前选了「不用技能」 |
| `null` | 没有沿用：从未选过，或记下的技能已停用 / 删除（此时后端按自动处理） |

前端（三处输入框共用 `SkillPicker`）：选择默认是「沿用」（`inherit`，请求**不带** `skill`）。项目有沿用时控件显示「技能 · 沿用：xxx」，首项为「沿用：xxx」，其后「自动 / 各技能 / 不用技能」；没有沿用时没有这一项，默认显示「技能」（自动）。显式选「自动」请求带 `skill: "auto"`。沿用按项目缓存，项目切换与每轮结束（控件重新可用）时重读；接口读不到按「没有沿用」显示，不影响创作。首页还没有项目，不读沿用。

## 4. 本轮实际用了哪个技能

任务结果（及会话消息里保存的出片结论）新增 `skill?: {id, name, mode, builtin?, recommended?, reason?, matchedRecommendation?}`，`mode` ∈ `forced` / `kept` / `auto`；本轮没用技能时不出现。`auto` 模式下只有 Agent 真的选用了清单里的某个技能才会出现。

第九轮 N-SK-FLOW 新增的可选字段（旧字段不变）：`builtin: true` 表示用的是内置技能；`recommended` / `reason` 是本轮自动推荐的技能名与原因（§9.2，只在有推荐时出现）；`matchedRecommendation` 表示 Agent 实际用的就是推荐的那个。

回复上方显示一行「本轮按『name』技能制作 · 你指定 / 沿用本项目 / 自动匹配」。

## 5. 方向样帧

模糊需求的首轮，Agent 可在提问的同时做 2–4 张不同方向的静帧，让用户看图选方向。

- Agent 写在工作副本 `sketches/NN/`：`index.tsx`（注册 id 为 `Sketches` 的合成，第 N 帧是第 N 个方向）、截帧出的 PNG、清单 `sketches.json`：`[{id, label, description?, file}]`。样帧不出视频、不登记版本、不算改工程；截帧占一次自检次数。
- 后端在副本关闭前取编号最大的 `sketches/NN/` 收集，逐张校验后存进项目 `.fengmotion/sketches/<requestId>/<id>.png`：最多 4 张，单张 ≤ 8 MB，必须是 PNG；`id` 只认 `[a-z0-9][a-z0-9-]{0,39}`，`file` 只认同目录下的 `*.png`。只改工作稿的轮次不收集。
- 任务结果新增 `sketches?: [{id, label, description?}]` 与 `requestId`；没有样帧时不出现。
- `GET /projects/{pid}/creation-jobs/{rid}/sketches/{sketchId}` 返回 PNG；`sketchId` 不合白名单或不存在时返回 404。前端只按「任务 + 样帧 id」读，不拼任何文件路径。
- 用户点「用这个方向」发回一条普通用户消息：`[sketch — <id>] 用「<label>」这个方向`。前端据此判定样帧卡「已选」（被选的卡标「已选」，其余按钮禁用），刷新后从历史消息里照样推得出来。
- 指引要求：这一轮没写出 `sketches.json`，回复里不得提样张、「看图选」「几版画面」。

## 6. 先对齐方向与已答判定

- 首轮且缺两项及以上关键决定时，Agent 只沟通不写工程：说出理解，给一张提问表单（`<question-form>`），末尾提示「也可以直接回复『直接做』」。任务状态为 `awaiting_info`，不画空成片卡、不挂「本轮没有改动工程」。
- 提问卡的答案消息以 `[form answers — <id>]` 开头；下一条用户消息就是答案时，提问卡显示「已回答」。
- `DirectionContext`：把同一会话里紧挨着本轮之前的几轮「只提问」带进指令。用户已经给了方向（表单答案、样帧选择、「直接做」「按推荐」「直接开始」）时，**这一轮必须开始制作，不再提问**。
- 需求核对（[frontend-cross-module.md §15.2](frontend-cross-module.md)）：以 `[form answers` / `[sketch` 开头的消息里，引号文字与数值是 Agent 写的选项文案，不作为必须上屏的项；只取其中用户选定的时长与画幅。

## 7. 已知缺口

- ~~刷新后对话页的技能控件回到「自动」~~（第九轮 F1 已修：控件读 §3.1 显示「沿用：xxx」）。
- ~~Agent 写的工程若在模块顶层引用尚未声明的组件，整片一帧都渲染不出~~（第九轮 F1 已修：出片前检查 + 回灌一次，见 §8）。

## 8. 出片前的可渲染性检查（第九轮 F1）

- 会出片的轮次（非 `outputMode: draft`）且 Agent 改过工程时，后端在写回、出片之前用自检同一截帧入口在工作副本里渲染首、中、尾 3 帧（打包 + 选合成 + 页面求值）。**不计入** Agent 的自检次数（检查前后 `.fengmotion/stills-budget.json` 原样还原）。
- 渲染报错（`render_failed` / `render_timeout` / `film_config_*` 等）时，把精简报错（一句错误 + 出错文件行，路径相对工程、不含本机目录）回灌给 Agent 修**一次**，修完再检查；渲染环境本身不可用（如没有 node）不算代码问题，跳过检查交给最终渲染。
- 报错位置：优先取 source map 还原帧，其次原始栈里的工程文件；选合成（`--meta-only`）阶段抛的错常常没有栈，此时对「Cannot access 'X' before initialization」按名字回工程源码找 `X` 的声明行（「src/Scene.tsx 第 N 行声明了 X，但在这之前就被用到」），跳过依赖与点目录。
- 回灌修好后（检查通过）：需求核对按修好的代码**重新核对一次**（只核对、不再回灌）——写坏的那一版读合成规格同样报错，时长 / 画幅会被记成「无法核对」。
- 回灌后仍渲染不出：任务 `failed`，错误码 `render_check_failed`，`error` 为白话说明（「这一版的画面代码有错误，渲染不出来；已经自动让 AI 修过一次……改动保留在工作稿里」+ 精简报错）；不再跑整片渲染，不登记版本；Agent 的改动已写回项目工作稿。会话里该轮回复照常保存，出片结论为 `failed`。

## 9. 内置三类片工作流（第九轮 N-SK-FLOW）

决策记录：[2026-11-27-内置三类片工作流](../../../docs/decisions/2026-11-27-内置三类片工作流.md)。

### 9.1 内置技能

- 三套：`fm-promo-video`（产品宣传片）、`fm-music-video`（音乐卡点短片）、`fm-talking-video`（口播加字幕）。随应用分发（jar 内 `builtin-skills/`），启动时读进内存。
- `GET /api/skills` 里排在最前，`builtin: true`，`source: "fengmotion/builtin"`，`packageId` 固定为 `00000000-0000-4000-8000-00000000b17e`。默认启用，停用与导入技能走同一个 `PUT /api/skills/{id}/enabled`。
- 导入技能与内置目录同名时，导入方的 slug 自动加后缀（如 `fm-music-video-2`），互不覆盖。
- 用到时与导入技能一样，只读复制进工作副本 `.fengmotion/skills/<目录>/`（§2）。
- 依赖动效组件包 v2（`film.config.json` 写 `"kit": "v2"`），须与 `n9-sk-kit` 分支一起合并；只合本分支时，按内置技能写的工程会被出片前检查（§8）拦下。
- 停用记录按技能 id 保存，id 由 `skillPath` 哈希得来，改目录名会让旧的停用记录失效。

### 9.2 自动推荐

- 只在本轮按自动匹配时生效（§3 的 `auto`）；指定或沿用技能时不推荐。
- 打分：上传音频，音乐类 +3；上传有人声的视频，口播类 +3（无人声视频 +1）；上传图片，宣传类 +2；需求文字每命中该类一个关键词 +1，最多 +3。
- 最高分低于 2 或两类并列时不推荐；同一类有多个技能时内置优先。
- 推荐写进本轮指令（技能名 + 原因）。Agent 不用推荐的技能时，须在 `decisions.md` 写一行理由。
- 结果字段见 §4：`recommended` / `reason` / `matchedRecommendation`。

### 9.3 流程修复（指引 v15）

- **RC1 续带附件**：同一会话续接 `awaiting_info` 轮时，上一轮 `kind=upload` 的引用并进本轮（同一文件不重复），其他引用以本轮为准。方向沟通文案按实际附件数写，不再一律写「附件照常可用」。
- **RC3 画幅与时长必问**：画幅（或平台）与时长是必须已知项。首轮原话缺任一项，就点名要求先出提问表单（推荐项放第一个），不默认横屏、不自定时长。只说了平台、没写比例时，按平台默认画幅算已知。用户说「直接做」「你决定」「不用问」等时跳过提问，但须在 `decisions.md` 写下定的画幅与时长。判断只看用户原话，不看系统拼进指令的技能清单。
- **需求核对新增**（[frontend-cross-module.md §15.2](frontend-cross-module.md)）：给了音频且没选无声版时，源码须挂 `<Audio>`，否则记「未找到」并回灌；字幕按原话记 on / off；「明确不要」的元素只列出，不标为核对通过。
