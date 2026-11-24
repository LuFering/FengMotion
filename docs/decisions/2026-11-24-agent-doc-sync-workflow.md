# AI Agent 入口分层与文档同步门禁

日期：2026-11-24 · 状态：已采纳
范围：跨端 / 流程
Owner：AGENTS.md

## 问题

此前项目在 `frontend/docs/dev/开发规范.md` 与 `frontend/docs/dev/决策记录/2026-10-22-协作分工与文档体系.md` 中已经设计过文档维护规则，但实际协作中 AI Agent 写完代码后仍频繁跳过文档更新，需要维护者手工补录进度与变更记录。根因有三点：

1. **入口断层**：仓库根目录以及 `backend/`、`desktop/` 均缺少 `AGENTS.md` / `CLAUDE.md`，AI 在仓库根或后端启动时不会自动加载任何约定；唯一存在的 `frontend/CLAUDE.md` 也未纳入文档同步要求。
2. **规则过深且缺少路由表**：文档维护规则埋在前端子目录的中文长文档中，跨端进度分散在多份文件，AI 无法快速判断某次改动应写入哪份规划文档。
3. **只有软提醒、没有机械门禁**：纯 Prompt 约定在长上下文和连续工具调用中容易被遗漏，缺少提交前检查、CI 校验与 Claude Code 结束前拦截。

## 决策

借鉴开源项目 `xerrors/Yuxi-Know` 的分层指令与契约校验思路，按 FengMotion 当前规模裁剪落地三层机制：

1. **分层 AI 入口（单一事实源 + 字符预算）**：
   - 在仓库根设立 [AGENTS.md](../../AGENTS.md)，并在 `backend/`、`frontend/`、`desktop/` 设立各自子树 `AGENTS.md`，按任务范围渐进加载、不重复复制规则。
   - 各目录配套 `CLAUDE.md`，通过 `@AGENTS.md` 引用同目录 `AGENTS.md`（兼顾 Claude Code 原生展开与 Windows 跨平台，避免 Git 符号链接兼容问题）。
   - 在根 `AGENTS.md` 顶部建立「代码改动 → 文档落点路由表」，把同步更新项目规划/进度文档定义为任务完成定义（DoD），同时给出明确的 Trivial 豁免与 `[skip-doc-check]` 口径。
2. **仓库级决策记录目录**：
   - 新增 `docs/decisions/` 承接跨端与流程决策，保留 `frontend/docs/dev/决策记录/` 历史链接不迁移。
3. **机械门禁兜底**：
   - 新增零依赖 Node 校验脚本 [verify-docs-sync.mjs](../../scripts/verify-docs-sync.mjs) 及其单元测试 [verify-docs-sync.test.mjs](../../scripts/verify-docs-sync.test.mjs)，统一检查入口完整性、字符预算、相对链接、个人路径泄露、决策格式、`CHANGELOG.md` 唯一且置顶的 `## 未发布` 结构，以及 `--working-tree` / `--staged` / `--base` 下的「实质源码改动必须伴随对应端或跨端规划/进度文档更新」。
   - 提供 Git `pre-commit` 钩子（[scripts/hooks/pre-commit](../../scripts/hooks/pre-commit)）、Claude Code `Stop` 钩子脚本（[scripts/claude-stop-doc-check.mjs](../../scripts/claude-stop-doc-check.mjs)，优先基于 `transcript_path` 仅校验本轮编辑的文件以消除脏工作区导致的误放行与纯问答误拦截，无 transcript 时回退 `--working-tree --sync-only`，并保留 `stop_hook_active` 防循环保护）及一键安装脚本（[scripts/install-agent-hooks.sh](../../scripts/install-agent-hooks.sh)）。
   - 在 [.github/workflows/checks.yml](../../.github/workflows/checks.yml) 增加 `docs-contracts` 任务，并在 [.github/PULL_REQUEST_TEMPLATE.md](../../.github/PULL_REQUEST_TEMPLATE.md) 中加入文档同步勾选栏。

## 替代方案

- **仅在 `CLAUDE.md` 加更长的提醒文案**：不引入脚本与钩子。历史实践已证明纯文本软约定在长会话中仍会被遗漏，且无法覆盖非 Claude 工具，弃。
- **完整照搬 Yuxi 的 Spec Loop 四态决策目录与独立 Reviewer 强制流程**：对当前单人/小团队规模维护成本过高，容易制造文档负担，只保留其核心骨架（分层 `AGENTS.md`、字符预算、链接与契约脚本、显式状态词），弃繁就简。
- **使用 Git 符号链接 `CLAUDE.md -> AGENTS.md`**：在 Windows 默认 `core.symlinks=false` 下可能检出为纯文本文件名导致失效，改用 `@AGENTS.md` 引用并由校验脚本检查一致性。

## 后果

- 无论从外层工作区、仓库根目录还是任意子模块启动 Claude Code、Codex、Antigravity 或 Cursor，都能立即读到文档同步规则与落点路由表。
- 实质源码改动若未更新规划/进度文档，会在三个时机被捕获：Claude Code 结束轮次前（`Stop` Hook）、本地 `git commit` 前（`pre-commit`）、以及 GitHub PR CI（`docs-contracts`）。
- 仅改注释、格式、单测或文档时不会误拦；确需豁免时可通过 `SKIP_DOC_CHECK=1` 或 `[skip-doc-check]` 显式声明，避免卡住紧急修复。
- 后续扩展各端 `AGENTS.md` 时受字符预算约束，超限时须下沉细节到专题文档，防止入口文件膨胀失效。

## 验证

- 运行 `node scripts/verify-docs-sync.mjs` 与 `node --test scripts/verify-docs-sync.test.mjs` 验证契约检查、预算守卫、死链检测、实质源码未同步拦截与 `[skip-doc-check]` 豁免。
- 通过本地 `Stop` Hook 脚本模拟输入（`stop_hook_active: false` 与 `true`）验证既能拦截未更新文档的源码改动，又不会触发无限循环。
