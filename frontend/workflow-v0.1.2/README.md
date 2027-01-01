# workflow-v0.1.2 · Prompt-first 项目上下文底座

> **当前定位**：本目录只负责项目上下文落盘与底座模板（不放创作门禁或校验器）。

## 职责分工

- **项目上下文底座（本目录）**：通过 `prompt-first/tools/init-project.mjs` 初始化 `prompt.original.md`（用户逐字原文）、`corrections.md`（追加修改意见）、`decisions.md`（关键决定）、`project.json`、`references/` 与 `qa/passes/`。
- **内置通用工作流**：已收口为内置默认技能 [fm-prompt-first/SKILL.md](../../backend/src/main/builtin-skills/fm-prompt-first/SKILL.md)（`内置通用工作流`，`workflow v0.1.2` Prompt-first 导演闭环），随后端 JAR 分发，未选用外部或垂类技能时默认启用。
- **旧 Structured 7 阶段归档**：原 `workflow-v0.1.1` 的 `intent/`、`director/`、`reference/`、`gates/`、`animation/`、`execution/` 及旧校验脚本已归档至 [docs/archive/workflow-v0.1.1-structured/](../../docs/archive/workflow-v0.1.1-structured/README.md)，仅供历史参考。

## 兼容模板

`prompt-first/templates/` 下保留的 `lookdev-brief.md`、`film-plan.md`、`quality-bar.md` **不再在项目初始化时自动生成**，仅用于 `WorkflowDraftService` 和 `WorkflowToolRunner.removeUntouchedGenericDrafts()` 对历史项目的模板比对与兼容。
