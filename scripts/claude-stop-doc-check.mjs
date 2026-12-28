#!/usr/bin/env node
/**
 * Claude Code Stop Hook：结束轮次前检查是否改了业务源码却忘了更新项目规划/进度文档。
 *
 * 安全与精准性保证：
 * - 若 stdin JSON 中 stop_hook_active === true，立即退出 0，绝不造成无限循环。
 * - 若 stdin JSON 提供可读的 transcript_path，则只提取「当前轮（最后一个人类提问之后）」
 *   通过 Edit/Write/MultiEdit/NotebookEdit 改动且位于仓库内的文件列表进行校验：
 *   1) 彻底消除「工作区残留旧 PROGRESS.md 改动导致新会话忘写文档被放行」的盲区；
 *   2) 彻底消除「纯问答/只读会话被他人脏工作区误拦截」的问题。
 * - 若本轮未使用文件编辑工具但执行了 Bash 命令，或未提供 transcript_path，则回退到
 *   verify-docs-sync.mjs --working-tree --sync-only。
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateDocSync } from "./verify-docs-sync.mjs";

const FILE_EDIT_TOOL_NAMES = new Set([
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "edit_file",
  "write_file",
]);

function isHumanUserEntry(entry) {
  if (!entry || typeof entry !== "object") return false;
  if (entry.isMeta === true) return false;
  const role = entry.message?.role ?? entry.type;
  if (role !== "user") return false;

  const content = entry.message?.content ?? entry.content;
  if (typeof content === "string") {
    return content.trim().length > 0;
  }
  if (Array.isArray(content)) {
    // tool_result 块属于工具回执，不算新一轮人类提问
    return content.some(
      (block) =>
        block &&
        typeof block === "object" &&
        block.type === "text" &&
        typeof block.text === "string" &&
        block.text.trim().length > 0,
    );
  }
  return false;
}

function collectToolUses(entry) {
  const blocks = [];
  const content = entry?.message?.content ?? entry?.content;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (block && typeof block === "object" && block.type === "tool_use") {
        blocks.push(block);
      }
    }
  }
  return blocks;
}

function toRepoRelative(repoRoot, rawPath) {
  if (!rawPath || typeof rawPath !== "string") return null;
  const resolvedRoot = path.resolve(repoRoot);
  const abs = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(resolvedRoot, rawPath);
  if (abs === resolvedRoot) return null;
  if (!abs.startsWith(resolvedRoot + path.sep)) return null;
  return path.relative(resolvedRoot, abs).replaceAll("\\", "/");
}

export function extractCurrentTurnActivity(transcriptText, repoRoot) {
  const entries = [];
  for (const line of transcriptText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed));
    } catch {
      // 忽略损坏或不完整的 JSONL 行
    }
  }

  let turnStart = 0;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (isHumanUserEntry(entries[i])) {
      turnStart = i;
      break;
    }
  }

  const editedFiles = new Set();
  let usedBash = false;
  let userText = "";

  for (let i = turnStart; i < entries.length; i += 1) {
    const entry = entries[i];
    if (i === turnStart) {
      const content = entry?.message?.content ?? entry?.content;
      if (typeof content === "string") {
        userText = content;
      } else if (Array.isArray(content)) {
        userText = content
          .filter((b) => b?.type === "text" && typeof b.text === "string")
          .map((b) => b.text)
          .join("\n");
      }
    }
    for (const tool of collectToolUses(entry)) {
      const name = String(tool.name ?? "");
      if (name === "Bash" || name === "bash" || name === "run_command") {
        usedBash = true;
      }
      if (!FILE_EDIT_TOOL_NAMES.has(name)) continue;
      const input = tool.input ?? {};
      const candidate = input.file_path ?? input.path ?? input.notebook_path;
      const rel = toRepoRelative(repoRoot, candidate);
      if (rel) {
        editedFiles.add(rel);
      }
    }
  }

  return {
    editedFiles: [...editedFiles],
    usedBash,
    userText,
  };
}

function blockWithMessage(scopeLabel, details) {
  console.error(
    [
      `【文档同步门禁】${scopeLabel}`,
      details,
      "请按仓库根 AGENTS.md 的「代码改动 → 文档落点路由表」补齐记录（如 PROGRESS.md / CHANGELOG.md / 对应端进度或契约），或在确属 Trivial 小修时于交付摘要写明豁免原因后再结束。",
    ].join("\n\n"),
  );
  process.exit(2);
}

function main() {
  let payload = {};
  try {
    const raw = readFileSync(0, "utf8").trim();
    if (raw) {
      payload = JSON.parse(raw);
    }
  } catch {
    // 忽略无法解析的 stdin，继续用默认空对象
  }

  if (payload.stop_hook_active === true) {
    process.exit(0);
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const verifier = path.join(scriptDir, "verify-docs-sync.mjs");

  if (!existsSync(verifier) || !existsSync(path.join(repoRoot, ".git"))) {
    process.exit(0);
  }

  const skipEnv = process.env.SKIP_DOC_CHECK === "1" || process.env.SKIP_DOC_CHECK === "true";

  // 优先按当前轮 transcript 精准检查，避免被脏工作区里旧的文档改动绕过
  const transcriptPath = typeof payload.transcript_path === "string" ? payload.transcript_path : "";
  if (transcriptPath && existsSync(transcriptPath)) {
    try {
      const transcriptText = readFileSync(transcriptPath, "utf8");
      const activity = extractCurrentTurnActivity(transcriptText, repoRoot);

      if (activity.editedFiles.length > 0) {
        const res = evaluateDocSync({
          changedFiles: activity.editedFiles,
          commitMessages: activity.userText ? [activity.userText] : [],
          skipEnv,
        });
        if (res.ok) {
          process.exit(0);
        }
        blockWithMessage(
          "检测到本轮会话修改了 FengMotion-desktop 业务源码，但本轮尚未同步更新项目规划/进度文档。",
          res.errors.join("\n"),
        );
      }

      // 本轮既没改文件也没跑 Bash，属纯问答/只读会话，直接放行
      if (!activity.usedBash) {
        process.exit(0);
      }
    } catch {
      // transcript 解析异常时降级回工作区检查
    }
  }

  const result = spawnSync(
    process.execPath,
    [verifier, "--working-tree", "--sync-only", "--root", repoRoot],
    {
      cwd: repoRoot,
      encoding: "utf8",
      env: process.env,
    },
  );

  if (result.status === 0) {
    process.exit(0);
  }

  const details = (result.stderr || result.stdout || "").trim();
  blockWithMessage(
    "检测到 FengMotion-desktop 工作区修改了业务源码，但尚未同步项目规划/进度文档。",
    details,
  );
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main();
}
