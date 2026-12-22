# 技能步骤运行（skill-workflow）

> 前端客户端：`src/api/skillWorkflow.ts`；界面：`features/workflow/components/SourceSkillWorkflowEditor.tsx`、`features/workbench/components/director/DirectorStepBar.tsx`、`DirectorStagePanel.tsx`。
> 后端：`backend/.../creation/skillworkflow/api/SkillWorkflowController.java`（`/api/projects/{projectId}/skill-workflow`）。
> 状态口径：步骤提交完成不代表作品质量通过，确认针对本次产物版本。

## 1. 读取与工作台激活

`GET /api/projects/{projectId}/skill-workflow` → `SkillWorkflowState`（`Cache-Control: no-store`）

工作台候选探测与一键激活：
- `GET /api/projects/{projectId}/skill-workflow/candidate?skillId=...` → `SkillWorkflowCandidate | null`（纯只读：未绑定步骤工作流时，按入参或 `.fengmotion/skill-choice.json` 检查是否选用了多步外部视频技能，未命中返回 `null`，不写磁盘、不报 409）。
- `POST /api/projects/{projectId}/skill-workflow/activate`（请求体可选 `{ "skillId": "..." }`）→ `SkillWorkflowState`（幂等：校验技能可执行后复用或落盘同源 `LocalStateStore` 工作流文档并写 `.fengmotion/workflow-binding.json`，使工作台导演阶段条与工作流画布共用同一份真实步骤台账）。

批量列表摘要：`GET /api/skill-workflows/summaries?projectIds=p1,p2,...` → `{ "items": SkillWorkflowSummary[] }`（`Cache-Control: no-store`）。纯只读，供工作流列表卡片展示多个关联项目的真实步骤完成度（`stepsTotal` / `completedCount` / `checkpointCount` / `overallStatus` / `currentStepId` / `steps[]`）及最新登记可预览产物（`latestPreviewArtifact`，前端仍通过受控 `/artifacts` 接口读取）；未绑定来源技能、项目不存在或不可用时静默跳过，不报错、不写磁盘台账。

```json
{
  "projectId": "...", "workflowId": "...", "skillId": "...",
  "integrationRevision": 2, "revision": 7,
  "activeRequestId": null,
  "steps": [{
    "id": "step-1", "title": "...", "instruction": "...", "sourceRef": "SKILL.md#L10-L20",
    "checkpoint": false, "outputs": ["..."],
    "status": "pending|running|needs_input|awaiting_confirmation|completed|failed|cancelled|stale",
    "requestId": null, "artifacts": [{ "path": "...", "sha256": "...", "sizeBytes": 1 }],
    "message": null,
    "skippedReason": null
  }],
  "canRender": false,
  "renderReadyReason": null
}
```

- 后端可能额外返回 `stepsTotal`；前端忽略。
- `canRender=true` 除全部步骤已完成外，还要求项目工作目录真实存在出片入口 `film.config.json`；否则 `canRender=false` 并通过 `renderReadyReason` 如实告知原因。
- **GET 只显示 / 接回，不自动 run。** 步骤数以前端固定的 `integration.spec.steps` 为准，按 `stepId` 对齐后端状态；没有记录即「尚未开始」。

## 2. 运行 / 确认 / 跳过

`POST /skill-workflow/run`

```json
{ "requestId": "uuid", "expectedRevision": 7, "integrationRevision": 2, "stepId": "step-1",
  "instruction": "本轮用户原话", "harness": "codex", "model": "…", "reasoningEffort": "…",
  "references": [{ "id": "upload:...", "role": "context", "kind": "upload", "fileId": "...", "name": "song.mp3", "purpose": "audio", "label": "song.mp3 · 音频" }] }
```

`POST /skill-workflow/confirm`

```json
{ "requestId": "uuid", "expectedRevision": 7, "integrationRevision": 2, "stepId": "step-1" }
```

`POST /skill-workflow/skip`

```json
{ "requestId": "uuid", "expectedRevision": 7, "integrationRevision": 2, "stepId": "step-3", "reason": "无参考视频，跳过分析" }
```

- 返回同样是 `SkillWorkflowState`；进度由 GET 轮询（界面 3s）。
- `POST /run` 支持透传 `references`（通过既有上传接口上传的音/视/图素材、`.srt` 字幕及 `.md/.txt` 资料文档），后端将其写入 `public/uploads/`、`public/captions/` 或 `reference-uploads/`；即使首轮 Agent 返回 `awaiting_user` 未修改源码，步骤工作流也会将上传文件持久保留在项目中，并在每步指令自动列出当前工程已有的全部上传素材与参考/字幕清单；对 `native-page` 技能不再注入 Remotion `OffthreadVideo`/`staticFile` 强指令。
- 来源技能步骤工作流通过 `SkillWorkspaceFiles` 跨步骤增量持久化项目根下的非源码工作目录与中间产物（如 `mv/`、`evidence/`、`fixtures/`、`lib/`、`kit/`、`fonts/`、`voice/`、`out/`、`renders/`、`covers/`、`reference-uploads/`、`lyrics.srt` 等），跳过隐藏目录与依赖缓存并逐级校验符号链接与 SHA-256 基线。
- 前置产物通过 `StepInputs` 核对 hash 并复制到 `.fengmotion/step-inputs/`（上限 200 文件 / 512MB）；所有前置产物先全量核对真实存在与 hash 一致性，仅缺失或被篡改时 409 拦截，完好但超出本轮副本预算的较早产物按近期优先复制并记入 `omitted`，避免长流程触发不可解除的 409 死锁。
- `POST /skip` 同样按 `requestId` 幂等与 `expectedRevision` / `integrationRevision` 乐观锁保护，且严格校验前置步骤顺序；跳过后的步骤记为 `completed` 并记录 `skippedReason`。
- `requestId` 是一次运行的唯一身份，持久在 sessionStorage（项目 + 工作流 + 接入说明版本 + 步骤 + 本轮原话 + 附带引用）；丢回执时只按同一身份 GET，不换 UUID。界面 run / skip 请求同时用 `requestId` 作幂等键。
- `expectedRevision` 不一致 → 409：界面提示刷新并保留用户意见。400/404/409/422 视为确定未受理，丢弃身份；超时/断网/5xx 保留身份以便接回。
- 引擎选择取当前 `readHarnessSelection()`，不默认换模型。

GET也可对账已终结作业并保存真实状态，绝不启动新任务。

## 3. 取消

运行中停止沿用既有 `POST /api/projects/{pid}/creation-jobs/{requestId}/cancel`；界面等到 GET 返回该请求的明确终态；仅cancelled显示已停止，已完成则显示实际结束，读失败不当取消。

## 4. 出片

`canRender=true` 时界面显示「去工作台出片」；只做导航，不自动渲染。

## 5. 后台约束与恢复

- 固定project/workflow/skill/integrationRevision；初次GET无台账返回revision1和pending，不写入、不制作。请求修订失效409。
- run只做本步工作稿，允许本步样帧/短片/声音工具；不自动提交平台成片版本。普通creation请求不接受伪造skillStep。
- 候选副本关闭前按requestId暂存报告与成果，作业真实终态后归档。产物路径、大小和hash核对；需要确认的步骤进入awaiting_confirmation，AI自报ready不等于用户批准。未报告/未完成归needs_input。
- 首步原话保留，后续步收到本流程原需求、已确认成果在本轮副本中的实际路径。前置产物缺失/变化拒绝继续。
- 每步写回范围由 `StepWriteGuard.effectiveAllowed(allowedWrites, outputs, instruction, isLastStep)` 计算：前期策划/调研/分镜步骤保持严格隔离，仅放行显式 `allowedWrites` 与 `outputs` 中的非核心安全路径，严禁修改 `src/*` 与 `film.config.json`；导出/自检修补步骤（指令明确要求修改 `film.jsx`/`film.js`、重建海报、重跑 `mix_audio.py` 或报错必须改且 `allowedWrites` 为空）与工作流末步自动放行平台出片桥接与修补目录（含 `film.config.json` 与 `src/`），保证 `native-page` 末步可完成 `native-adapter` 桥接。条件可选步骤可通过 `POST /skip` 显式跳过并记录 `skippedReason`。
- 成果登记与前置输入体积上限：单产物上限 256MB，单步产物总上限与前置步骤输入总上限 512MB，可容纳高清样片、无损母带音频与配乐素材。
- 轮询对账（`syncRunning`）保留 `CreationJobs` 登记的 Agent 完整回复文本并写入步骤 `message`，确保 `needs_input` 阶段的追问与说明在前端完整展示。
- 读取旧修订台账时先备份旧记录再建立新修订pending；不继承完成，原视频/源码不变。
- 成果读取GET `/skill-workflow/artifacts?stepId=&path=`仅允许当前台账登记且hash一致的归档。HTML/SVG/未知格式下载，不执行。
- canRender表示流程步骤全部完成、最后工作稿仍对应且项目目录真实存在 `film.config.json` 出片入口，不代表存在有效成片或音画/内容/审美已验收；缺少入口时 `canRender=false` 并返回 `renderReadyReason`。

## 6. 前端恢复与历史

请求连同expectedRevision、模型和原话持久保存；同一未确认请求不换身份或内容，切项目只隔离响应。确认并继续先取真实确认回执，再提交一个下一步请求；最后一步只确认。取消读取失败继续显示未确认，任务若已完成如实显示完成。旧四节点流程历史保存；当前步骤不能走通用多create执行器。

## 7. 画布显示与操作（2026-11-29）

默认展示整份来源步骤，详情按点选展开并可关闭；成果/步骤要求两个页签均只读。节点成果窗口只能显示登记的图片或声明产出列表，不能从旧视频截假成果。短标题/文件标签是展示层，不修改spec.steps或身份。

步骤目录、缩放、适配、当前步骤定位不写业务状态；拖位置及整理布局只保存sourceStepPositions，不改原顺序/连线语义、不启动制作。已有用户位置继续保留。全图适配可缩小，100%与当前步骤可回到可读大小；窄窗详情为浮层。

### 2026-12-23 · 作业收尾

同一请求已写入作业终态但仍占用项目时，步骤轮询保持 running 和 activeRequestId，待项目占位释放后再对账并允许下一轮。普通作业查询仍可看到持久化结果。此规则不改变重启后的补记行为。
