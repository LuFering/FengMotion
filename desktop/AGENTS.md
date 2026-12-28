# Desktop Agent 约定

本目录承载 Electron 桌面壳（`electron/`）、资源准备与部署脚本（`scripts/`）以及打包配置（`electron-builder.config.mjs`）。动手前先读仓库根 [AGENTS.md](../AGENTS.md) 与 [desktop/README.md](README.md)。

## 1. 桌面端核心边界

- **三态严格区分**：「仓库源码已改」「本机已安装桌面已更新」「GitHub Release 已发布」是三个独立状态，文档和汇报中严禁混淆。
- **运行时资源对齐**：桌面应用运行时同时依赖前端 `dist`、后端 JAR、JRE、Remotion 脚本（含 `timeline.mjs`、`shot-assembly.mjs`、`inspect-source-target.mjs`、`source-write-guard.mjs`）、`live-preview/` 与 `workflow-v0.1.1/`。改动任一运行时文件时，须核对 `scripts/` 与 `electron-builder.config.mjs` 是否完整打包。
- **跨平台诚实**：Linux 本机实测通过不代表 Windows / macOS 安装包已验证；未在目标平台实测时须明确标明「未执行」。
- **禁止提交生成产物**：`build/`、`release/` 与打包缓存不纳入版本控制。

## 2. 验证命令

在 `desktop/` 目录下执行：

```bash
npm run build:shell
```

若涉及资源脚本或打包流程，另行按需执行 `npm run resources` / `npm run dist:linux` 并记录实际产物与验证范围。

## 3. 桌面端文档同步落点

改完桌面端实质代码后、宣告完成前，同步文档并在仓库根目录运行 `node scripts/verify-docs-sync.mjs --working-tree`：

- 桌面壳、打包资源、启动参数或安装脚本变更 → 更新 [../PROGRESS.md](../PROGRESS.md)、[../CHANGELOG.md](../CHANGELOG.md) `## 未发布`，必要时同步 [README.md](README.md) 与 [../frontend/docs/dev/桌面打包与更新.md](../frontend/docs/dev/桌面打包与更新.md)。
- 推进交付与协作项 → 更新 [../ROADMAP.md](../ROADMAP.md) P3 对应条目。
