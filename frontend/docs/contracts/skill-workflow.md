# 技能步骤运行（skill-workflow）

> 前端客户端：`src/api/skillWorkflow.ts`；界面：`features/workflow/components/SourceSkillWorkflowEditor.tsx`。
> 后端：`backend/.../creation/skillworkflow/api/SkillWorkflowController.java`（`/api/projects/{projectId}/skill-workflow`）。
> 状态口径：步骤提交完成不代表作品质量通过，确认针对本次产物版本。

## 1. 读取

`GET /api/projects/{projectId}/skill-workflow` → `SkillWorkflowState`（`Cache-Control: no-store`）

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
    "message": null
  }],
  "canRender": false
}
```

- 后端可能额外返回 `stepsTotal`；前端忽略。
- **GET 只显示 / 接回，不自动 run。** 步骤数以前端固定的 `integration.spec.steps` 为准，按 `stepId` 对齐后端状态；没有记录即「尚未开始」。

## 2. 运行 / 确认

`POST /skill-workflow/run`

```json
{ "requestId": "uuid", "expectedRevision": 7, "integrationRevision": 2, "stepId": "step-1",
  "instruction": "本轮用户原话", "harness": "codex", "model": "…", "reasoningEffort": "…" }
```

`POST /skill-workflow/confirm`

```json
{ "requestId": "uuid", "expectedRevision": 7, "integrationRevision": 2, "stepId": "step-1" }
```

- 返回同样是 `SkillWorkflowState`；进度由 GET 轮询（界面 3s）。
- `requestId` 是一次运行的唯一身份，持久在 sessionStorage（项目 + 工作流 + 接入说明版本 + 步骤 + 本轮原话）；丢回执时只按同一身份 GET，不换 UUID。界面 run 请求同时用 `requestId` 作幂等键。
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
- 每步allowedWrites校验将写回的源码与笔记；越界整轮拒绝，原工程保持。条件不适用也要有说明成果，确认点仍需确认。
- 读取旧修订台账时先备份旧记录再建立新修订pending；不继承完成，原视频/源码不变。
- 成果读取GET `/skill-workflow/artifacts?stepId=&path=`仅允许当前台账登记且hash一致的归档。HTML/SVG/未知格式下载，不执行。
- canRender表示流程步骤完成且最后工作稿仍对应，不代表存在有效成片、音画/内容/审美已验收。

## 6. 前端恢复与历史

请求连同expectedRevision、模型和原话持久保存；同一未确认请求不换身份或内容，切项目只隔离响应。确认并继续先取真实确认回执，再提交一个下一步请求；最后一步只确认。取消读取失败继续显示未确认，任务若已完成如实显示完成。旧四节点流程历史保存；当前步骤不能走通用多create执行器。

## 7. 画布显示与操作（2026-11-29）

默认展示整份来源步骤，详情按点选展开并可关闭；成果/步骤要求两个页签均只读。节点成果窗口只能显示登记的图片或声明产出列表，不能从旧视频截假成果。短标题/文件标签是展示层，不修改spec.steps或身份。

步骤目录、缩放、适配、当前步骤定位不写业务状态；拖位置及整理布局只保存sourceStepPositions，不改原顺序/连线语义、不启动制作。已有用户位置继续保留。全图适配可缩小，100%与当前步骤可回到可读大小；窄窗详情为浮层。
