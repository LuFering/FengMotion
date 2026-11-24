#!/usr/bin/env node
/**
 * FengMotion 文档同步与 AI 入口契约校验脚本（零外部依赖，兼容 Node 22+）。
 *
 * 用法：
 *   node scripts/verify-docs-sync.mjs                  # 检查 AI 入口、预算、链接、决策格式
 *   node scripts/verify-docs-sync.mjs --working-tree   # 额外检查工作区源码改动是否同步更新规划/进度文档
 *   node scripts/verify-docs-sync.mjs --staged         # 额外检查暂存区（供 git pre-commit 使用）
 *   node scripts/verify-docs-sync.mjs --base origin/main # 额外检查 PR / 分支差异（供 CI 使用）
 *   node scripts/verify-docs-sync.mjs --working-tree --sync-only # 仅检查文档同步（供 Agent Stop Hook 使用）
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const AGENTS_FILE_BUDGETS = {
  "AGENTS.md": 4500,
  "backend/AGENTS.md": 2600,
  "frontend/AGENTS.md": 4800,
  "desktop/AGENTS.md": 1600,
};

export const CLAUDE_SHIMS = [
  { claude: "CLAUDE.md", agents: "AGENTS.md" },
  { claude: "backend/CLAUDE.md", agents: "AGENTS.md" },
  { claude: "frontend/CLAUDE.md", agents: "AGENTS.md" },
  { claude: "desktop/CLAUDE.md", agents: "AGENTS.md" },
];

export const CORE_DOCS_TO_CHECK_LINKS = [
  "AGENTS.md",
  "backend/AGENTS.md",
  "frontend/AGENTS.md",
  "desktop/AGENTS.md",
  "PROGRESS.md",
  "ROADMAP.md",
  "CHANGELOG.md",
  "docs/decisions/README.md",
];

const DECISION_FILE_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9\u4e00-\u9fa5][a-z0-9-\u4e00-\u9fa5]*\.md$/i;
const DECISION_REQUIRED_HEADINGS = ["## 问题", "## 决策", "## 替代方案", "## 后果", "## 验证"];

const SUBSTANTIAL_CODE_RULES = [
  { area: "backend", match: (f) => /^backend\/src\/main\//.test(f) },
  { area: "backend", match: (f) => /^backend\/remotion\//.test(f) },
  { area: "backend", match: (f) => /^backend\/dsh-plugin\//.test(f) },
  {
    area: "frontend",
    match: (f) =>
      /^frontend\/src\//.test(f) &&
      !/(?:^|\/)(?:__tests__|tests)\//.test(f) &&
      !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f),
  },
  { area: "frontend", match: (f) => /^frontend\/live-preview\//.test(f) },
  { area: "desktop", match: (f) => /^desktop\/electron\//.test(f) },
  { area: "desktop", match: (f) => /^desktop\/scripts\//.test(f) },
  { area: "desktop", match: (f) => f === "desktop/electron-builder.config.mjs" },
];

const PLANNING_DOC_RULES = [
  { scopes: ["backend", "frontend", "desktop"], match: (f) => /^PROGRESS\.md$/.test(f) },
  { scopes: ["backend", "frontend", "desktop"], match: (f) => /^ROADMAP\.md$/.test(f) },
  { scopes: ["backend", "frontend", "desktop"], match: (f) => /^CHANGELOG\.md$/.test(f) },
  { scopes: ["backend", "frontend", "desktop"], match: (f) => /^docs\/decisions\/.+\.md$/.test(f) },
  { scopes: ["frontend"], match: (f) => /^frontend\/docs\/dev\/开发进度\.md$/.test(f) },
  { scopes: ["frontend", "backend"], match: (f) => /^frontend\/docs\/contracts\/.+\.md$/.test(f) },
  { scopes: ["frontend"], match: (f) => /^frontend\/docs\/design\/.+\.md$/.test(f) },
  { scopes: ["frontend"], match: (f) => /^frontend\/docs\/dev\/决策记录\/.+\.md$/.test(f) },
  { scopes: ["frontend"], match: (f) => /^frontend\/ARCHITECTURE\.md$/.test(f) },
  { scopes: ["backend"], match: (f) => /^backend\/docs\/当前实现状态\.md$/.test(f) },
  { scopes: ["backend"], match: (f) => /^backend\/docs\/audits\/.+\.md$/.test(f) },
  { scopes: ["backend"], match: (f) => /^backend\/ARCHITECTURE\.md$/.test(f) },
  { scopes: ["backend"], match: (f) => /^backend\/SYSTEM_MAP\.md$/.test(f) },
  { scopes: ["desktop"], match: (f) => /^desktop\/README\.md$/.test(f) },
];

const AREA_LABELS = {
  backend: "后端",
  frontend: "前端",
  desktop: "桌面端",
};

const BACKEND_API_RE = /^backend\/src\/main\/.*\/api\/.*\.java$/;
const CONTRACT_DOC_RE = /^frontend\/docs\/contracts\/.+\.md$/;
const SKIP_TOKEN = "[skip-doc-check]";

const LOCAL_PATH_LEAK_PATTERNS = [
  /(?:^|[\s("'`])\/home\/(?!<)(?!user\b)(?!ubuntu\b)(?!runner\b)(?!your[a-z-]*\b)[a-zA-Z0-9._-]+\//,
  /(?:^|[\s("'`])\/Users\/(?!<)(?!user\b)(?!runner\b)(?!your[a-z-]*\b)[a-zA-Z0-9._-]+\//,
  /[A-Za-z]:\\Users\\(?!<)(?!user\b)(?!runner\b)(?!your[a-z-]*\b)[a-zA-Z0-9._-]+\\/,
];

function stripCodeBlocksAndInlineCode(markdown) {
  const lines = markdown.split(/\r?\n/);
  const kept = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const line of lines) {
    const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (!inFence && m) {
      inFence = true;
      fenceChar = m[1][0];
      fenceLen = m[1].length;
      continue;
    }
    if (inFence) {
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        inFence = false;
      }
      continue;
    }
    // 去掉行内反引号片段，避免代码样例误报链接
    kept.push(line.replace(/`[^`]*`/g, ""));
  }
  return kept.join("\n");
}

export function extractLocalMarkdownLinks(markdown) {
  const cleaned = stripCodeBlocksAndInlineCode(markdown);
  const links = [];
  const re = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match;
  while ((match = re.exec(cleaned)) !== null) {
    const rawTarget = match[1].replace(/^<|>$/g, "");
    if (
      !rawTarget ||
      rawTarget.startsWith("#") ||
      rawTarget.startsWith("http://") ||
      rawTarget.startsWith("https://") ||
      rawTarget.startsWith("mailto:") ||
      rawTarget.startsWith("data:")
    ) {
      continue;
    }
    links.push(rawTarget);
  }
  return links;
}

export function checkMarkdownLinks(root, relFile, errors) {
  const absFile = path.join(root, relFile);
  if (!existsSync(absFile)) {
    errors.push(`缺少核心文档：${relFile}`);
    return;
  }
  const content = readFileSync(absFile, "utf8");
  const rootResolved = path.resolve(root);
  const fileDir = path.dirname(absFile);

  for (const rawTarget of extractLocalMarkdownLinks(content)) {
    const withoutQueryOrHash = rawTarget.split("#")[0].split("?")[0];
    if (!withoutQueryOrHash) continue;

    if (path.isAbsolute(withoutQueryOrHash)) {
      errors.push(`${relFile} 包含绝对路径链接（应使用相对路径）：${rawTarget}`);
      continue;
    }

    let decoded = withoutQueryOrHash;
    try {
      decoded = decodeURIComponent(withoutQueryOrHash);
    } catch {
      // 保留原值以便报错
    }

    const resolved = path.resolve(fileDir, decoded);
    if (!resolved.startsWith(rootResolved + path.sep) && resolved !== rootResolved) {
      errors.push(`${relFile} 链接越出仓库根目录：${rawTarget}`);
      continue;
    }
    if (!existsSync(resolved)) {
      errors.push(`${relFile} 存在失效链接：${rawTarget}`);
    }
  }
}

export function checkLocalPathLeaks(root, relFile, errors) {
  const absFile = path.join(root, relFile);
  if (!existsSync(absFile)) return;
  const lines = readFileSync(absFile, "utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const pattern of LOCAL_PATH_LEAK_PATTERNS) {
      if (pattern.test(line)) {
        errors.push(`${relFile}:${i + 1} 疑似硬编码本机用户绝对路径，请改用相对路径或 ~`);
        break;
      }
    }
  }
}

export function checkChangelogStructure(root, errors) {
  const absFile = path.join(root, "CHANGELOG.md");
  if (!existsSync(absFile)) return;
  const cleaned = stripCodeBlocksAndInlineCode(readFileSync(absFile, "utf8"));
  const h2Headings = [];
  for (const line of cleaned.split(/\r?\n/)) {
    const m = line.match(/^##\s+(.+?)\s*$/);
    if (m) {
      h2Headings.push(m[1]);
    }
  }
  const unreleasedIndices = [];
  for (let i = 0; i < h2Headings.length; i += 1) {
    if (h2Headings[i] === "未发布") {
      unreleasedIndices.push(i);
    }
  }
  if (unreleasedIndices.length > 1) {
    errors.push(
      `CHANGELOG.md 存在重复的 "## 未发布" 段落（共 ${unreleasedIndices.length} 处），请合并为顶部唯一段落`,
    );
  } else if (unreleasedIndices.length === 1 && unreleasedIndices[0] > 0) {
    errors.push(
      `CHANGELOG.md 的 "## 未发布" 必须位于所有已发布版本段之前（当前排在第 ${unreleasedIndices[0] + 1} 个二级标题）`,
    );
  }
}

export function checkStaticContracts(root) {
  const errors = [];
  const warnings = [];

  // 1. AGENTS.md 存在与字符预算
  for (const [relFile, maxChars] of Object.entries(AGENTS_FILE_BUDGETS)) {
    const absFile = path.join(root, relFile);
    if (!existsSync(absFile)) {
      errors.push(`缺少 AI 入口文件：${relFile}`);
      continue;
    }
    const content = readFileSync(absFile, "utf8");
    const len = content.length;
    if (len > maxChars) {
      errors.push(
        `${relFile} 字符数超预算（当前 ${len}，上限 ${maxChars}）：请把细节下沉到专题文档，保持入口精炼`,
      );
    }
  }

  // 2. CLAUDE.md 引用一致性
  for (const { claude, agents } of CLAUDE_SHIMS) {
    const absClaude = path.join(root, claude);
    if (!existsSync(absClaude)) {
      errors.push(`缺少 Claude 入口文件：${claude}`);
      continue;
    }
    const content = readFileSync(absClaude, "utf8").trim();
    const expectedImport = `@${agents}`;
    if (!content.includes(expectedImport)) {
      errors.push(`${claude} 必须包含 "${expectedImport}" 以与 ${agents} 保持单一事实源`);
    }
  }

  // 3. 决策记录目录格式与索引检查
  const decisionsDir = path.join(root, "docs/decisions");
  const decisionsIndexPath = path.join(decisionsDir, "README.md");
  if (!existsSync(decisionsIndexPath)) {
    errors.push("缺少决策记录索引：docs/decisions/README.md");
  } else {
    const indexContent = readFileSync(decisionsIndexPath, "utf8");
    const entries = readdirSync(decisionsDir).filter((name) => name.endsWith(".md") && name !== "README.md");
    for (const name of entries) {
      const rel = `docs/decisions/${name}`;
      if (!DECISION_FILE_RE.test(name)) {
        errors.push(`${rel} 命名不符合 YYYY-MM-DD-<主题>.md 规范`);
      }
      const content = readFileSync(path.join(decisionsDir, name), "utf8");
      if (!/状态：/.test(content)) {
        errors.push(`${rel} 缺少 "状态：" 元信息`);
      }
      if (!/Owner：/.test(content)) {
        errors.push(`${rel} 缺少 "Owner：" 元信息`);
      }
      for (const heading of DECISION_REQUIRED_HEADINGS) {
        if (!content.includes(heading)) {
          errors.push(`${rel} 缺少必填章节 "${heading}"`);
        }
      }
      if (!indexContent.includes(name)) {
        errors.push(`${rel} 未在 docs/decisions/README.md 索引中登记`);
      }
      checkMarkdownLinks(root, rel, errors);
      checkLocalPathLeaks(root, rel, errors);
    }
  }

  // 4. 核心入口与规划文档的链接及路径脱敏检查
  for (const relFile of CORE_DOCS_TO_CHECK_LINKS) {
    checkMarkdownLinks(root, relFile, errors);
    checkLocalPathLeaks(root, relFile, errors);
  }

  // 5. CHANGELOG.md 唯一置顶 "## 未发布" 校验
  checkChangelogStructure(root, errors);

  return { errors, warnings };
}

export function evaluateDocSync({ changedFiles, commitMessages = [], skipEnv = false }) {
  const normalized = [...new Set(changedFiles.map((f) => f.replaceAll("\\", "/").trim()).filter(Boolean))];
  const codeByArea = { backend: [], frontend: [], desktop: [] };

  for (const file of normalized) {
    for (const rule of SUBSTANTIAL_CODE_RULES) {
      if (rule.match(file)) {
        codeByArea[rule.area].push(file);
        break;
      }
    }
  }

  const touchedCode = [...codeByArea.backend, ...codeByArea.frontend, ...codeByArea.desktop];
  const docsByArea = { backend: [], frontend: [], desktop: [] };
  const touchedDocs = [];

  for (const file of normalized) {
    const matchedRule = PLANNING_DOC_RULES.find((rule) => rule.match(file));
    if (!matchedRule) continue;
    touchedDocs.push(file);
    for (const scope of matchedRule.scopes) {
      docsByArea[scope].push(file);
    }
  }

  const touchedApi = normalized.filter((file) => BACKEND_API_RE.test(file));
  const touchedContracts = normalized.filter((file) => CONTRACT_DOC_RE.test(file));

  const warnings = [];
  if (touchedApi.length > 0 && touchedContracts.length === 0) {
    warnings.push(
      `检测到后端 API 文件变更（${touchedApi.slice(0, 3).join(", ")}${touchedApi.length > 3 ? " 等" : ""}），请核对 frontend/docs/contracts/ 是否需要同步。`,
    );
  }

  if (touchedCode.length === 0) {
    return { ok: true, skipped: false, touchedCode, touchedDocs, errors: [], warnings };
  }

  const skippedByCommit = commitMessages.some((msg) => msg.includes(SKIP_TOKEN));
  if (skipEnv || skippedByCommit) {
    return {
      ok: true,
      skipped: true,
      reason: skipEnv ? "SKIP_DOC_CHECK=1" : SKIP_TOKEN,
      touchedCode,
      touchedDocs,
      errors: [],
      warnings,
    };
  }

  const uncoveredAreas = Object.entries(codeByArea)
    .filter(([area, files]) => files.length > 0 && docsByArea[area].length === 0)
    .map(([area]) => area);

  if (uncoveredAreas.length === 0) {
    return { ok: true, skipped: false, touchedCode, touchedDocs, errors: [], warnings };
  }

  const suggestions = ["PROGRESS.md（跨端进度入口）", "CHANGELOG.md（## 未发布 段）"];
  if (uncoveredAreas.includes("frontend")) {
    suggestions.push("frontend/docs/dev/开发进度.md");
  }
  if (uncoveredAreas.includes("backend")) {
    suggestions.push("backend/docs/当前实现状态.md 或 backend/docs/audits/YYYY-MM-DD-*.md");
  }
  if (uncoveredAreas.includes("desktop")) {
    suggestions.push("desktop/README.md 或 ROADMAP.md");
  }

  const uncoveredCode = uncoveredAreas.flatMap((area) => codeByArea[area]);
  const preview = uncoveredCode.slice(0, 6).join("\n  - ");
  const more = uncoveredCode.length > 6 ? `\n  - ... 共 ${uncoveredCode.length} 个源码文件` : "";

  const header =
    touchedDocs.length > 0
      ? `检测到${uncoveredAreas.map((a) => AREA_LABELS[a]).join("、")}实质业务源码已改动，但已改文档（${touchedDocs.join(", ")}）未覆盖对应端或跨端进度入口。`
      : "检测到实质业务源码已改动，但未同步更新任何项目规划/进度文档。";

  const message = [
    header,
    `已改动源码：\n  - ${preview}${more}`,
    `请至少更新对应文档后重试：\n  - ${suggestions.join("\n  - ")}`,
    `若本次确属 Trivial 小修（纯注释/格式/无关功能微调），请在交付说明中写明豁免原因，提交时加 ${SKIP_TOKEN} 或设置 SKIP_DOC_CHECK=1。`,
  ].join("\n");

  return { ok: false, skipped: false, touchedCode, touchedDocs, errors: [message], warnings };
}

function runGit(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function parseNullList(output) {
  return output.split("\0").filter(Boolean);
}

function getWorkingTreeChangedFiles(root) {
  const out = runGit(root, ["status", "--porcelain=v1", "-z", "-uall"]);
  const entries = out.split("\0");
  const files = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (status.includes("R") || status.includes("C")) {
      // rename/copy 格式：新路径在当前项，旧路径在下一项
      files.push(filePath);
      i += 1;
    } else {
      files.push(filePath);
    }
  }
  return files;
}

function getStagedChangedFiles(root) {
  const out = runGit(root, ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMRTUXB"]);
  return parseNullList(out);
}

function getBaseDiffInfo(root, baseRef) {
  const filesOut = runGit(root, ["diff", "--name-only", "-z", "--diff-filter=ACMRTUXB", `${baseRef}...HEAD`]);
  const msgOut = runGit(root, ["log", "--format=%B%x00", `${baseRef}..HEAD`]);
  return {
    changedFiles: parseNullList(filesOut),
    commitMessages: parseNullList(msgOut),
  };
}

function parseArgs(argv) {
  const opts = {
    mode: "static",
    baseRef: null,
    syncOnly: false,
    root: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--working-tree") {
      opts.mode = "working-tree";
    } else if (arg === "--staged") {
      opts.mode = "staged";
    } else if (arg === "--base") {
      opts.mode = "base";
      opts.baseRef = argv[i + 1];
      i += 1;
      if (!opts.baseRef) {
        throw new Error("--base 需要指定基准引用，例如 --base origin/main");
      }
    } else if (arg === "--sync-only") {
      opts.syncOnly = true;
    } else if (arg === "--root") {
      opts.root = argv[i + 1];
      i += 1;
    } else if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return opts;
}

function resolveDefaultRoot() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(scriptDir, "..");
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[verify-docs-sync] 参数错误：${err.message}`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(
      [
        "用法: node scripts/verify-docs-sync.mjs [选项]",
        "  (默认)                 仅检查 AI 入口、预算、链接与决策格式",
        "  --working-tree         同时检查工作区未提交的源码改动是否同步文档",
        "  --staged               同时检查 git 暂存区（pre-commit 使用）",
        "  --base <ref>           同时检查 <ref>...HEAD 差异（CI / PR 使用）",
        "  --sync-only            仅执行源码/文档同步检查",
        "  --root <dir>           指定仓库根目录",
      ].join("\n"),
    );
    process.exit(0);
  }

  const root = path.resolve(opts.root ?? resolveDefaultRoot());
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    console.error(`[verify-docs-sync] 无效仓库根目录：${root}`);
    process.exit(2);
  }

  const errors = [];
  const warnings = [];

  if (!opts.syncOnly) {
    const staticResult = checkStaticContracts(root);
    errors.push(...staticResult.errors);
    warnings.push(...staticResult.warnings);
  }

  let syncSummary = null;
  if (opts.mode !== "static") {
    let changedFiles = [];
    let commitMessages = [];
    try {
      if (opts.mode === "working-tree") {
        changedFiles = getWorkingTreeChangedFiles(root);
      } else if (opts.mode === "staged") {
        changedFiles = getStagedChangedFiles(root);
      } else if (opts.mode === "base") {
        const diffInfo = getBaseDiffInfo(root, opts.baseRef);
        changedFiles = diffInfo.changedFiles;
        commitMessages = diffInfo.commitMessages;
      }
    } catch (err) {
      console.error(`[verify-docs-sync] 读取 Git 差异失败：${err.message}`);
      process.exit(2);
    }

    const skipEnv = process.env.SKIP_DOC_CHECK === "1" || process.env.SKIP_DOC_CHECK === "true";
    syncSummary = evaluateDocSync({ changedFiles, commitMessages, skipEnv });
    errors.push(...syncSummary.errors);
    warnings.push(...syncSummary.warnings);
  }

  for (const w of warnings) {
    console.warn(`[verify-docs-sync] 提示：${w}`);
  }

  if (errors.length > 0) {
    console.error(`[verify-docs-sync] 检查未通过（共 ${errors.length} 项）：`);
    for (const e of errors) {
      console.error(`\n- ${e}`);
    }
    process.exit(1);
  }

  if (syncSummary?.skipped) {
    console.log(`[verify-docs-sync] 通过（文档同步检查已显式豁免：${syncSummary.reason}）`);
  } else if (syncSummary && syncSummary.touchedCode.length > 0) {
    console.log(
      `[verify-docs-sync] 通过（源码 ${syncSummary.touchedCode.length} 项，同步文档 ${syncSummary.touchedDocs.length} 项：${syncSummary.touchedDocs.join(", ")}）`,
    );
  } else {
    console.log("[verify-docs-sync] 通过（AI 入口、链接、预算与决策契约全部有效）");
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main();
}
