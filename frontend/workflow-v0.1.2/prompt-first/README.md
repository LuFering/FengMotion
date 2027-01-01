# Prompt-first 上下文底座（workflow v0.1.2）

本目录只包含 `init-project.mjs` 与基础模板：

- `tools/init-project.mjs`：初始化项目目录，写入 `prompt.original.md`、`corrections.md`、`decisions.md`、`project.json` 并建立 `references/`、`qa/passes/`；支持 `--check` 校验。
- `templates/`：`prompt.original.md`、`corrections.md`、`decisions.md` 用于初始化；`lookdev-brief.md`、`film-plan.md`、`quality-bar.md` 仅按需创建或供旧项目模板比对使用。

完整导演方法（视觉命题、先编码再渲染、按需工作稿、截帧自检与按需打磨）已封装为内置通用工作流 `backend/src/main/builtin-skills/fm-prompt-first/SKILL.md`（workflow v0.1.2）。
