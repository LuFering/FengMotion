# 契约 · 技能直接驱动创作（第九轮 L2，2026-11-27，已实现）

导入的 skill 包里每个 `SKILL.md` 都是一个「技能」：导入即可用，可在主创作流里指定、自动匹配或沿用。包的导入与静态清点见 [skill-package.md](skill-package.md)；本页只管「技能怎么进入创作」。

## 1. 导入即可用

- `POST /api/skill-packages/import` 成功后，包内每个 `SKILL.md` 立即出现在技能清单里，默认启用，不必先跑映射或生成视频类型。
- `GET /api/skills`：可用技能清单，数组元素 `{id, packageId, source, commitSha, name, description, skillPath, slug, enabled, fileCount}`。`id` 为 `<packageId>.<短哈希>`，跨重启稳定。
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
| 不带（或 `auto`） | 自动：项目此前选用过技能则**沿用**（`kept`）；此前明确选了「不用」则继续不用；否则把启用的技能清单交给 Agent 自行匹配（`auto`） |
| `none` | 本轮不用技能，并记为项目选择 |
| 技能 `id` | 指定（`forced`）；该技能已停用或不存在时按自动处理（记 INFO） |

- 项目选择存于 `.fengmotion/skill-choice.json`。
- 前端：三处输入框（首页、对话页、工作台右栏）挂同一个技能控件，选项为「自动 / 各技能 / 不用技能」。选择**按会话**记在内存里；首页选的技能在建好会话后转给新会话（`moveSkillChoice(HOME_KEY, sessionId)`）。「自动」不往请求体带 `skill` 字段。
- 创作指纹：带 `skill` 时参与指纹（换技能是另一份请求）；不带时与旧指纹一致。

## 4. 本轮实际用了哪个技能

任务结果（及会话消息里保存的出片结论）新增 `skill?: {id, name, mode}`，`mode` ∈ `forced` / `kept` / `auto`；本轮没用技能时不出现。`auto` 模式下只有 Agent 真的选用了清单里的某个技能才会出现。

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

- 刷新后对话页的技能控件回到「自动」（选择只在前端内存里），实际仍沿用项目技能；回复上的标注是准确的。
- Agent 写的工程若在模块顶层引用尚未声明的组件，整片一帧都渲染不出；本轮未截帧时自检拦不住，表现为「渲染失败」。
