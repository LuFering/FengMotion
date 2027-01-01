# workflow-v0.1.1 Structured 7 阶段归档

本目录仅保留历史设计参考，**不参与运行时、不打进安装资源、不再作为默认创作门禁**。

## 归档原因

- 原 `workflow-v0.1.1` 的 Structured 路径（`intent/`、`director/`、`reference/`、`gates/`、`animation/`、`execution/` 及对应 `validate-*.mjs`）从未在后端编排落地，且原 `DESIGN.md` 已注明其尚未证明优于 Prompt-first。
- 2027-01-01 起按「形式 B」重构收口，避免两套工作流体系并存打架。

## 活跃去向

- **默认创作工作流（Prompt-first 导演闭环）**：收口至 `backend/src/main/builtin-skills/fm-prompt-first/`（含 `SKILL.md`、`templates/visual-encoding.ts`），作为未选用外部或垂类技能时的内置默认技能，随 JAR 分发并在工作流页可见、可开关。
- **项目上下文底座**：保留在 `frontend/workflow-v0.1.1/`（仅负责 `prompt.original.md`、`corrections.md`、`decisions.md`、`project.json`、`references/` 与 `qa/passes/` 初始化，以及供兼容旧项目比对用的 `templates/` 副本）。
