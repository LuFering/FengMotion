#!/usr/bin/env bash
# 一键为本机仓库启用文档同步门禁：
# 1. 配置 Git core.hooksPath 指向 scripts/hooks（触发 pre-commit 校验）
# 2. 安全合并 Claude Code Stop Hook 到仓库 .claude/settings.json（已 gitignore，不影响他人）

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

chmod +x "${REPO_ROOT}/scripts/hooks/pre-commit" \
  "${REPO_ROOT}/scripts/verify-docs-sync.mjs" \
  "${REPO_ROOT}/scripts/claude-stop-doc-check.mjs"

git -C "${REPO_ROOT}" config core.hooksPath scripts/hooks
echo "[install-agent-hooks] Git hooks 已指向 scripts/hooks (pre-commit 生效；紧急跳过可用 SKIP_DOC_CHECK=1)"

CLAUDE_SETTINGS="${REPO_ROOT}/.claude/settings.json"
mkdir -p "${REPO_ROOT}/.claude"

node - "${CLAUDE_SETTINGS}" <<'EOF'
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const settingsPath = process.argv[2];
const hookCommand = 'node "${CLAUDE_PROJECT_DIR}/scripts/claude-stop-doc-check.mjs"';

let data = {};
if (existsSync(settingsPath)) {
  try {
    data = JSON.parse(readFileSync(settingsPath, "utf8"));
  } catch (err) {
    console.error(`[install-agent-hooks] 解析已有 ${settingsPath} 失败：${err.message}`);
    process.exit(1);
  }
}

data.hooks ??= {};
data.hooks.Stop ??= [];

const alreadyRegistered = data.hooks.Stop.some(
  (entry) =>
    Array.isArray(entry?.hooks) &&
    entry.hooks.some((h) => typeof h?.command === "string" && h.command.includes("claude-stop-doc-check.mjs")),
);

if (!alreadyRegistered) {
  data.hooks.Stop.push({
    hooks: [
      {
        type: "command",
        command: hookCommand,
        timeout: 15,
      },
    ],
  });
  writeFileSync(settingsPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  console.log(`[install-agent-hooks] 已向 ${settingsPath} 写入 Claude Code Stop Hook`);
} else {
  console.log(`[install-agent-hooks] ${settingsPath} 已存在文档同步 Stop Hook，跳过写入`);
}
EOF
