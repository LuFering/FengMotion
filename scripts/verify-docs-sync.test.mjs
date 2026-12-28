import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { extractCurrentTurnActivity } from "./claude-stop-doc-check.mjs";
import {
  AGENTS_FILE_BUDGETS,
  checkChangelogStructure,
  checkStaticContracts,
  evaluateDocSync,
  extractLocalMarkdownLinks,
} from "./verify-docs-sync.mjs";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const STOP_HOOK_SCRIPT = path.join(THIS_DIR, "claude-stop-doc-check.mjs");
const REAL_REPO_ROOT = path.resolve(THIS_DIR, "..");

function writeRel(root, relPath, content) {
  const abs = path.join(root, relPath);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function createValidRepoFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fm-doc-sync-"));
  writeRel(dir, "AGENTS.md", "# Root\n\n参见 [PROGRESS.md](PROGRESS.md) 和 [backend/AGENTS.md](backend/AGENTS.md)\n");
  writeRel(dir, "CLAUDE.md", "@AGENTS.md\n");
  writeRel(dir, "backend/AGENTS.md", "# Backend\n\n见 [../AGENTS.md](../AGENTS.md)\n");
  writeRel(dir, "backend/CLAUDE.md", "@AGENTS.md\n");
  writeRel(dir, "frontend/AGENTS.md", "# Frontend\n\n见 [../AGENTS.md](../AGENTS.md)\n");
  writeRel(dir, "frontend/CLAUDE.md", "@AGENTS.md\n");
  writeRel(dir, "desktop/AGENTS.md", "# Desktop\n\n见 [../AGENTS.md](../AGENTS.md)\n");
  writeRel(dir, "desktop/CLAUDE.md", "@AGENTS.md\n");
  writeRel(dir, "PROGRESS.md", "# 进度\n");
  writeRel(dir, "ROADMAP.md", "# 路线图\n");
  writeRel(dir, "CHANGELOG.md", "# 变更日志\n");
  writeRel(
    dir,
    "docs/decisions/README.md",
    "# 决策\n\n- [2026-11-24-demo.md](2026-11-24-demo.md)\n",
  );
  writeRel(
    dir,
    "docs/decisions/2026-11-24-demo.md",
    "# 示例\n\n日期：2026-11-24 · 状态：已采纳\nOwner：AGENTS.md\n\n## 问题\nA\n## 决策\nB\n## 替代方案\nC\n## 后果\nD\n## 验证\nE\n",
  );
  return dir;
}

test("evaluateDocSync: 改业务源码但未改规划文档时拦截", () => {
  const res = evaluateDocSync({
    changedFiles: ["backend/src/main/java/com/fengmotion/server/project/ProjectService.java"],
  });
  assert.equal(res.ok, false);
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0], /PROGRESS\.md/);
  assert.match(res.errors[0], /backend\/docs\/当前实现状态\.md/);
});

test("evaluateDocSync: 改业务源码并同步更新 PROGRESS.md 时通过", () => {
  const res = evaluateDocSync({
    changedFiles: ["frontend/src/features/workbench/Workbench.tsx", "PROGRESS.md"],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.touchedDocs, ["PROGRESS.md"]);
});

test("evaluateDocSync: 改后端 API 但未改契约时发出提醒但不阻塞（前提已更新进度文档）", () => {
  const res = evaluateDocSync({
    changedFiles: [
      "backend/src/main/java/com/fengmotion/server/project/api/ProjectController.java",
      "PROGRESS.md",
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /frontend\/docs\/contracts\//);
});

test("evaluateDocSync: 仅改单测或文档时不误拦", () => {
  const res = evaluateDocSync({
    changedFiles: [
      "backend/src/test/java/com/fengmotion/server/ProjectTest.java",
      "frontend/src/features/workbench/foo.test.ts",
      "README.md",
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.touchedCode.length, 0);
});

test("evaluateDocSync: 支持 [skip-doc-check] 与 SKIP_DOC_CHECK=1 显式豁免", () => {
  const byCommit = evaluateDocSync({
    changedFiles: ["desktop/electron/main.ts"],
    commitMessages: ["style(desktop): 格式化注释 [skip-doc-check]"],
  });
  assert.equal(byCommit.ok, true);
  assert.equal(byCommit.skipped, true);

  const byEnv = evaluateDocSync({
    changedFiles: ["desktop/electron/main.ts"],
    skipEnv: true,
  });
  assert.equal(byEnv.ok, true);
  assert.equal(byEnv.skipped, true);
});

test("extractLocalMarkdownLinks: 忽略代码块与外部 URL", () => {
  const md = [
    "看 [外链](https://example.com) 和 [锚点](#top) 以及 [文档](PROGRESS.md#section)",
    "```md",
    "[代码块内假链接](not-exist.md)",
    "```",
    "行内 `[行内假链接](also-not-exist.md)` 不应提取",
  ].join("\n");
  assert.deepEqual(extractLocalMarkdownLinks(md), ["PROGRESS.md#section"]);
});

test("checkStaticContracts: 合法仓库夹具通过，死链/超预算/本机路径/缺失章节均失败", () => {
  const dir = createValidRepoFixture();
  try {
    assert.deepEqual(checkStaticContracts(dir).errors, []);

    // 死链
    writeRel(dir, "PROGRESS.md", "# 进度\n\n见 [不存在](docs/missing.md)\n");
    assert.ok(checkStaticContracts(dir).errors.some((e) => e.includes("失效链接")));
    writeRel(dir, "PROGRESS.md", "# 进度\n");

    // 硬编码本机路径
    writeRel(dir, "PROGRESS.md", "# 进度\n\n日志位于 /home/alice/project/out.log\n");
    assert.ok(checkStaticContracts(dir).errors.some((e) => e.includes("绝对路径")));
    writeRel(dir, "PROGRESS.md", "# 进度\n");

    // 超字符预算
    writeRel(dir, "desktop/AGENTS.md", "a".repeat(AGENTS_FILE_BUDGETS["desktop/AGENTS.md"] + 10));
    assert.ok(checkStaticContracts(dir).errors.some((e) => e.includes("字符数超预算")));
    writeRel(dir, "desktop/AGENTS.md", "# Desktop\n");

    // 决策记录缺少章节且未入索引
    writeRel(dir, "docs/decisions/2026-11-25-bad.md", "# 缺章节\n\n状态：提议\n");
    const errs = checkStaticContracts(dir).errors;
    assert.ok(errs.some((e) => e.includes("Owner：")));
    assert.ok(errs.some((e) => e.includes("## 决策")));
    assert.ok(errs.some((e) => e.includes("未在 docs/decisions/README.md 索引中登记")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("checkChangelogStructure: 唯一置顶 未发布 通过，重复或置后失败", () => {
  const dir = createValidRepoFixture();
  try {
    // 合法：唯一置顶
    writeRel(dir, "CHANGELOG.md", "# 版本记录\n\n## 未发布\n\n- A\n\n## 0.1.3\n\n- B\n");
    const okErrors = [];
    checkChangelogStructure(dir, okErrors);
    assert.deepEqual(okErrors, []);

    // 重复 ## 未发布
    writeRel(dir, "CHANGELOG.md", "# 版本记录\n\n## 未发布\n\n- A\n\n## 0.1.3\n\n## 未发布\n\n- C\n");
    const dupErrors = [];
    checkChangelogStructure(dir, dupErrors);
    assert.ok(dupErrors.some((e) => e.includes("重复")));

    // ## 未发布 排在已发布版本之后
    writeRel(dir, "CHANGELOG.md", "# 版本记录\n\n## 0.1.3\n\n- B\n\n## 未发布\n\n- C\n");
    const orderErrors = [];
    checkChangelogStructure(dir, orderErrors);
    assert.ok(orderErrors.some((e) => e.includes("之前")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("evaluateDocSync: 跨端隔离——只改前端文档不能掩盖后端源码改动", () => {
  const blocked = evaluateDocSync({
    changedFiles: [
      "backend/src/main/java/com/fengmotion/server/project/ProjectService.java",
      "frontend/docs/dev/开发进度.md",
    ],
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors[0], /后端/);
  assert.match(blocked.errors[0], /backend\/docs\/当前实现状态\.md/);

  const okWithBackendDoc = evaluateDocSync({
    changedFiles: [
      "backend/src/main/java/com/fengmotion/server/project/ProjectService.java",
      "backend/docs/当前实现状态.md",
    ],
  });
  assert.equal(okWithBackendDoc.ok, true);

  const okWithCrossDoc = evaluateDocSync({
    changedFiles: [
      "backend/src/main/java/com/fengmotion/server/project/ProjectService.java",
      "PROGRESS.md",
    ],
  });
  assert.equal(okWithCrossDoc.ok, true);
});

test("claude-stop-doc-check: 基于当前轮 transcript 精准拦截（即使工作区已有旧 PROGRESS.md 改动）", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fm-stop-hook-"));
  try {
    const srcFile = path.join(REAL_REPO_ROOT, "frontend/src/app/App.tsx");
    const docFile = path.join(REAL_REPO_ROOT, "PROGRESS.md");

    // 场景 1：第 1 轮改了代码+PROGRESS.md，第 2 轮只改了代码忘了改文档
    const tBlocked = path.join(dir, "turn2-missing-doc.jsonl");
    writeFileSync(
      tBlocked,
      [
        JSON.stringify({ type: "user", message: { role: "user", content: "第一轮修复" } }),
        JSON.stringify({
          type: "assistant",
          message: {
            role: "assistant",
            content: [
              { type: "tool_use", name: "Edit", input: { file_path: srcFile } },
              { type: "tool_use", name: "Edit", input: { file_path: docFile } },
            ],
          },
        }),
        JSON.stringify({ type: "user", message: { role: "user", content: "第二轮再改一下 App.tsx" } }),
        JSON.stringify({
          type: "assistant",
          message: {
            role: "assistant",
            content: [{ type: "tool_use", name: "Edit", input: { file_path: srcFile } }],
          },
        }),
        JSON.stringify({
          type: "user",
          message: { role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "ok" }] },
        }),
      ].join("\n"),
      "utf8",
    );

    const activity = extractCurrentTurnActivity(
      [
        JSON.stringify({ type: "user", message: { role: "user", content: "第一轮" } }),
        JSON.stringify({
          type: "assistant",
          message: { role: "assistant", content: [{ type: "tool_use", name: "Edit", input: { file_path: docFile } }] },
        }),
        JSON.stringify({ type: "user", message: { role: "user", content: "第二轮" } }),
        JSON.stringify({
          type: "assistant",
          message: { role: "assistant", content: [{ type: "tool_use", name: "Edit", input: { file_path: srcFile } }] },
        }),
      ].join("\n"),
      REAL_REPO_ROOT,
    );
    assert.deepEqual(activity.editedFiles, ["frontend/src/app/App.tsx"]);

    // 即使真实仓库工作区此刻已有 PROGRESS.md 修改，Stop Hook 仍应拦截（exit 2）
    const resBlocked = spawnSync(process.execPath, [STOP_HOOK_SCRIPT], {
      input: JSON.stringify({ stop_hook_active: false, transcript_path: tBlocked }),
      encoding: "utf8",
    });
    assert.equal(resBlocked.status, 2);
    assert.match(resBlocked.stderr, /本轮会话修改了 FengMotion-desktop 业务源码/);

    // stop_hook_active=true 放行，防循环
    const resLoopGuard = spawnSync(process.execPath, [STOP_HOOK_SCRIPT], {
      input: JSON.stringify({ stop_hook_active: true, transcript_path: tBlocked }),
      encoding: "utf8",
    });
    assert.equal(resLoopGuard.status, 0);

    // 场景 2：本轮同时更新了 PROGRESS.md → 放行（exit 0）
    const tSynced = path.join(dir, "turn2-synced.jsonl");
    writeFileSync(
      tSynced,
      [
        JSON.stringify({ type: "user", message: { role: "user", content: "修改并补文档" } }),
        JSON.stringify({
          type: "assistant",
          message: {
            role: "assistant",
            content: [
              { type: "tool_use", name: "Edit", input: { file_path: srcFile } },
              { type: "tool_use", name: "Edit", input: { file_path: docFile } },
            ],
          },
        }),
      ].join("\n"),
      "utf8",
    );
    const resSynced = spawnSync(process.execPath, [STOP_HOOK_SCRIPT], {
      input: JSON.stringify({ stop_hook_active: false, transcript_path: tSynced }),
      encoding: "utf8",
    });
    assert.equal(resSynced.status, 0);

    // 场景 3：纯问答（无编辑、无 Bash）→ 放行（exit 0）
    const tQa = path.join(dir, "qa.jsonl");
    writeFileSync(
      tQa,
      [
        JSON.stringify({ type: "user", message: { role: "user", content: "你好" } }),
        JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "你好" }] } }),
      ].join("\n"),
      "utf8",
    );
    const resQa = spawnSync(process.execPath, [STOP_HOOK_SCRIPT], {
      input: JSON.stringify({ stop_hook_active: false, transcript_path: tQa }),
      encoding: "utf8",
    });
    assert.equal(resQa.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
