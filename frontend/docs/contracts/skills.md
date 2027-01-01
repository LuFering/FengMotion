# 契约 · 技能直接驱动创作（第九轮 L2，2026-11-27，已实现）

导入的 skill 包里每个 `SKILL.md` 都是一个「技能」：导入即可用，可在主创作流里指定、自动匹配或沿用。包的导入与静态清点见 [skill-package.md](skill-package.md)；本页只管「技能怎么进入创作」。

## 1. 导入即可用

- `POST /api/skill-packages/import` 成功后，包内每个 `SKILL.md` 立即出现在技能清单里，默认启用，不必先跑映射或生成视频类型。
- `GET /api/skills`：可用技能清单，数组元素 `{id, packageId, source, commitSha, name, description, skillPath, slug, enabled, fileCount, builtin}`。`id` 为 `<packageId>.<短哈希>`，跨重启稳定。`builtin`（第九轮 N-SK-FLOW）为 `true` 的是随应用分发的内置技能，见 §9。
- `PUT /api/skills/{id}/enabled`，请求体 `{enabled: boolean}`：启用 / 停用。停用的技能不进清单、不参与自动匹配。
- 前端导入面板在成功后提示「已加入 N 个技能」。

## 2. 原文保真（只读副本）

- 本轮用到的技能，原文整目录（`references/`、`template/`、`scripts/`）复制到工作副本 `.fengmotion/skills/<目录>/`，只读；不进源码指纹，不写回项目。
- 导入/绑定本身不执行包内脚本；创作Agent在显式发送后按项目指引使用技能。原生HTML/Canvas/GSAP走原生页面桥接分支，保留源镜头与工具；其他技能按通用适配。原生适配当前验证范围见本轮验收，不能把导入成功说成完整出片已验收。
- 未绑定的兼容自动选择中，缺原文可不列出；已明确绑定的技能缺失、停用或无法复制时明确报错，不能静默回退内置技能。

## 3. 请求里的技能选择

创作请求（`POST /projects/{pid}/creation-jobs`、对话流消息、工作台修改）新增可选字段 `skill`：

| 取值 | 含义 |
|---|---|
| 不带 | 沿用：项目此前选用过技能则**沿用**（`kept`）；此前明确选了「不用」则继续不用；否则把启用的技能清单交给 Agent 自行匹配（`auto`） |
| `auto` | （第九轮 F1 起）用户显式选「自动」：**不沿用**旧技能，把清单交给 Agent 重新匹配；Agent 没选中任何技能时清掉项目的沿用记录 |
| `none` | 本轮不用技能，并记为项目选择 |
| 技能 `id` | 指定（`forced`）；该技能已停用或不存在时按自动处理（记 INFO） |

- 项目选择存于 `.fengmotion/skill-choice.json`。
- 前端：三处输入框（首页、对话页、工作台右栏）挂同一个技能控件，选项为「自动 / 各技能 / 不用技能」。选择**按会话**记在内存里；首页选的技能在建好会话后转给新会话（`moveSkillChoice(HOME_KEY, sessionId)`）。默认「沿用」不往请求体带 `skill`；显式「自动」带 `skill: "auto"`。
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

任务结果（及会话消息里保存的出片结论）新增 `skill?: {id, name, mode, builtin?, recommended?, reason?, matchedRecommendation?}`，`mode` ∈ `forced` / `kept` / `default` / `auto`；本轮没用技能时不出现。`default` 表示未选用外部或垂类技能时默认启用「内置通用工作流」（`workflow v0.1.2` / `fm-prompt-first`），不写入 `.fengmotion/skill-choice.json`。前端 `SkillPicker` 在无沿用记录且启用了 `fm-prompt-first` 时默认显示「默认：内置通用工作流」。`auto` 模式下只有 Agent 真的选用了清单里的某个技能才会出现。

第九轮 N-SK-FLOW 新增的可选字段（旧字段不变）：`builtin: true` 表示用的是内置技能；`recommended` / `reason` 是历史自动推荐字段（当前已移除关键词自动推荐）。

回复上方显示一行「本轮按『name』技能制作 · 你指定 / 沿用本项目 / 默认工作流 / 自动匹配」。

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

- 当前仅内置一套：「内置通用工作流」（`workflow v0.1.2` / `fm-prompt-first`，Prompt-first 导演闭环）。原 4 套垂类内置技能（`fm-promo-video`、`fm-music-video`、`fm-talking-video`、`fm-cinema-3d`）已移除；随应用分发（jar 内 `builtin-skills/`），启动时读进内存。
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

### 9.4 第二批修复（N-SK-FLOW，指引 v16）

- **RC5 系统前缀不算用户原话**（`creation/service/UserWords`）：前端在意图里拼的内容包括时间段前缀「修改时间段：第 X 秒 至 第 Y 秒（时长 Z 秒）」及其后几行说明、`修改目标：…`、「用户指定的目标与上下文…」整段目标 JSON、结尾的固定提醒。后端统一剥掉这些系统文字，剥完剩下的才是用户原话：
  - corrections.md 的「用户原话」和需求提取都只用剥完的用户原话。旧工程里已经被原样记下的前缀，读取时同样会剥掉；
  - 发给 Agent 时，系统文字改写成白话的「本轮说明（不是用户原话）」，例如「改动范围：第 0 秒到第 20.07 秒这一段……不是成片时长」「用户指着第 20.07 秒这一帧（场景 2）——这是被指的画面时间，不是目标时长」。不再给 Agent 看裸 id（`preview:scene:2:live:20067`）；
  - 需求按轮次判定，以最新一轮原话为准。最新一轮说「片长 / 时长别动」「还是原来那么长」时，旧的时长要求作废，改为核对 `duration_kept`：动手前先读出当前片长，出片前对照，误差 1.5 帧以内算通过；
  - 前端发出的前缀格式不变。N-FE-B 若改前端前缀，后端识别规则要同步改（见 `UserWords` 的常量）。
- **RC8 出片前看画面本身**（`FrameAudit`）：
  - 在改过工程且本轮要出片时抽取最多 24 帧（含首、中、尾；短片约每秒、长片等距）。P 轮补充 RGB 颜色边界与原像素边界覆盖，避免等亮异色和细线被误判。相邻低细节样本跨度达到 1 秒时，回灌 Agent 截帧确认一次，再复查；抽样不证明中间每一帧都异常，也不能保证发现所有一秒黑段；
  - `checks.items[]` 的 `kind: "frames"`、标签「画面黑屏与空镜抽样检查」：完整样本未见异常为 `passed`；异常样本均近黑为 `missing`；有亮度但细节少（疑似空镜或有意留白）为 `unverifiable`。初次或复查缺帧、PNG 损坏均为 `unverifiable`，不以空列表判通过。`detail` 明确限定抽样证据；
  - 回灌后重新读帧率并核对片长等需求，检查耗时/帧号/回灌标记取复查结果；复查渲染失败仍按 §8 处理，环境不可用保持跳过，不能沿用旧帧；
  - 用户明确要黑场时沿用整轮豁免；「不要黑屏」「修复黑屏」不豁免，后续提到黑场的纠正覆盖先前意见。当前不解析局部黑场的精确允许时段，复杂自然语言仍可能无法识别；
  - 音乐工作流自检要求确认主体确实可见，检查 SVG 与局部帧号；有意留白可记录理由，但记录不会让低细节检查自动通过。
  - 要字幕、但这一轮一帧都没截过的，追加一项「字幕截帧确认」，记为 `missing`。
- **RC7 失败原因与续做**：
  - 创作任务（`GET /projects/{pid}/creation-jobs[/{rid}]`）新增两个顶层字段，未失败时都为 `null`。一是 `errorCode`，取值 `payload_too_large`（请求体超限）/ `agent_timeout`（超时）/ `agent_start_failed`（引擎没启动）/ `agent_failed`（中途出错）/ `render_check_failed` 等；二是 `draftKept`，为 `true` 表示中断前已做好的改动已写回工作稿；
  - `error` 改为白话，例如「这一轮制作做了 20 分钟还没做完，已经停下。这一轮已经做好的改动保留在工作稿里，说『继续』就会接着做」，不再写「无法启动创作 agent」；
  - 同一会话下一轮发现上一轮超时且留了稿，会在指令开头加「接着上一轮做，不要从头重写」。前端的「继续」按钮由 N-FE-A 做：发一条「继续」即可，不需要新接口。
- **RC12 推荐**：上传了有人声的视频、又没有单独给音乐时，直接推口播类，文字里的「卡点」「高潮」等词不会翻盘。推荐关键词只看用户原话，界面拼的定位说明和 Agent 上一轮的提问都不算。
- **本机地址**：意图与引用里的 `http://127.0.0.1:<端口>` / `localhost:<端口>` 前缀在入口剥掉，只留 `/api/...` 相对路径，工程状态里不再写死端口。
- **指引 v16**：自检必须在具体时刻截成片的帧来确认，字幕挑有人说话的时刻，高潮挑那一段中间，有音频的要确认挂了 `<Audio>`；回复只写截帧里确认过的东西；制作过程中的叙述用白话，不说 NaN、`<Sequence>`、组件名这类词。三套内置工作流的出片前自检各加一条「看的是成片，不是代码」。

## 10. Q 轮真实制作补修（2026-11-27）

- 表单中的音频、字幕、排除项只提取用户选中的答案与续行，题目「要不要价格」不算用户拒绝价格；明确后续「显示/加回」可撤销对应旧排除，其他约束保留。画幅、片长保留既有提取规则。
- 产品工作流明确问声音方向；样帧不编参数；多品牌素材确认主产品，实际主体轮廓尺寸和安全区中线须看帧核对。口播工作流补烧录字幕、短关键词卡和原话校正要求。
- 完整对话页最后一轮已改稿可发起现有 `/render-jobs`，沿用版本/源码指纹校验与幂等；成功卡显示返回版本与文件，下载只取该卡的文件。历史修改卡不提供重新渲染旧稿的假入口。
- 历史提问卡从下一条真实答案消息还原问题/答案，未取得答案时只说明后续已确认，不补造选择。

## 11. 明确项目工作流绑定（2026-12-26）

普通画布保存 `projectId` 只改变制作目标。显式设为默认、替换默认、删除当前技能定义时才写项目绑定。工作台打开流程时重读绑定，必要时通过 `GET /api/local-documents/page` 按项目补读目标文档，未绑定且存在多张图时留给用户选择。

- `PUT`、`DELETE` 支持可选查询参数 `expectedWorkflowId`。省略时兼容旧调用，空串表示预期没有绑定，其他值表示预期的原工作流 ID。服务端在项目锁内比较，不符返回 409 `workflow_binding_changed`。先解绑并核对，再删除原文档。默认绑定仍引用的定义不能软删除或移到其他项目，冲突返回 409 `workflow_binding_referenced`。
- `POST /api/projects/{id}/workflow-binding/by-skill` 按所选技能同步。可选查询参数 `expectedWorkflowId` 与 PUT、DELETE 一致。空串要求当前未绑定，非空值要求仍为该工作流，冲突返回 409。设定、替换及解除均适用。省略时保留旧调用行为。画布仅关联制作项目时不调用此接口。新建引用返回的对应本机文档带有 `definitionKind=skill-reference`、`revision`、`createdAt`、`updatedAt`、`sourceSkillMeta`，内置技能带 `builtin=true`。已检查的多步视频技能固定 `sourceIntegrationRevision`，绑定响应带 `integrationRevision`。已保存但未通过检查的说明不能绑定。无图引用不生成图版本快照。
- 步骤草稿与附件按项目、工作流、来源技能、接入修订和步骤 ID 在当前窗口暂存。受理成功后只清除发出的内容，拒绝或迟到回执不能清空其他步骤。


- `GET /api/projects/{id}/workflow-binding`：无绑定返回JSON `null`；有绑定返回 `{workflowId,workflowName,skillId,name,source,commitSha,skillPath,packageId,boundAt,available,unavailableReason?}`。不缓存，`available`按实际来源重新核对。
- `PUT`同路径，请求 `{workflowId,workflowName,skillId}`：在项目锁内核对服务端已保存的workflow定义、projectId、sourceSkillId/sourceSkillMeta与catalog，元数据从catalog取值，原子写入`.fengmotion/workflow-binding.json`；重复请求保持时间，不自动制作。未同步报`workflow_not_synced`，不一致报`workflow_binding_mismatch`；任务中`project_busy`。
- `DELETE`同路径返回204，显式解除默认绑定，不删工作流、视频、源码或历史。
- 选择优先级：显式本轮`skill`覆盖 → 请求不带字段时严格用绑定 → 没绑定才兼容旧`skill-choice`和自动。单轮覆盖不改绑定或旧沿用记录；来源失效报`workflow_binding_unavailable`。损坏或不安全凭据不能当作没有绑定。
- `GET /skill-choice`保留`skillId/name`，扩展`available/unavailableReason/boundWorkflowId`。绑定失效仍返回原身份供界面提示；不得显示假自动。
- 绑定项目的旧`skill-guide.md`只在工作副本替换成本轮来源优先指引，原工程资料保留；旧preset来源不同禁止自动覆盖，报`workflow_binding_conflict`。
- 前端从`AvailableSkill`直接生成source-skill工作流，`WorkflowDef`保存`sourceSkillId/sourceSkillMeta`，不要求有损映射。显式“应用到项目”先保存并`flushLocalDocuments()`再绑定；选项目、普通保存或查看旧工作流不改默认。
- 待发送技能按会话持久化，首页按所选项目分开；刷新不能把明确选择改为自动。工作台读取已绑定workflowId，旧定义的updatedAt不能改变当前工作流。


## 2026-11-28 主流程与辅助技能分离

指定/沿用技能只确定主流程，不构成辅助库白名单。CreateAgentRunner每次仍调用CreationReferenceService并安装library工具，检索kind包括technique/capability/skill。导入技能完整包复制保留包内skillPath和同级依赖，不再2MiB静默裁剪；超限明确失败。接入说明独立修订、项目固定版本及生成后检查见[通用接入](skill-integration.md)，原文/源码读取和采用记录见[辅助检索](retrieval-source.md)。
