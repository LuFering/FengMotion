# Backend Agent 约定

本目录承载 Java 21 / Spring Boot / SQLite 后端与 `remotion/` 渲染脚本。动手前先读仓库根 [AGENTS.md](../AGENTS.md)；跨模块改动或不确定调用链时，先读 [SYSTEM_MAP.md](SYSTEM_MAP.md)、[ARCHITECTURE.md](ARCHITECTURE.md) 与 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 1. 不可破坏的后端边界

- **包职责与无环约束**：按业务域分包（`project` / `workflow` / `creation` / `render` / `artifact` / `task` / `chat` / `harness` / `skill` / `preset` / `asset` / `reference` / `fx` / `retrieval`），禁止重新引入单实现 `store/impl` 层，跨包改动必须通过 `ModuleLayoutTest`。
- **生产数据与运行进程隔离**：测试与联调一律使用隔离数据目录和项目副本，绝不直连桌面生产数据库，不未经许可替换或强杀正在运行的 8090 开发服务与已安装桌面 JAR。
- **事实来源与并发安全**：持久业务状态以 SQLite 与项目快照/清单为准，内存仅保存可丢弃句柄；文件读写必须限制在项目允许目录内并校验路径边界；长任务变更必须明确幂等、取消、重启恢复与失败清理语义。
- **能力诚实**：未接入能力返回 `capability_unavailable` 或明确状态，不得用假数据或空数组伪装成功。

## 2. 后端验证命令

在 `backend/` 目录下运行（JDK 21，显式隔离数据目录，不开启 `FENGMOTION_LIVE_TEST=1`）：

```bash
# 定向回归（按 DEVELOPMENT.md §3 选测试类）
mvn -B -Dstyle.color=never \
  -Dfengmotion.data-dir=./target/dev-check/data \
  -Dfengmotion.workspace-root=./target/dev-check/projects \
  -Dfengmotion.retrieval.enabled=false \
  -Dfengmotion.retrieval.embedding.api-key= \
  -Dtest=ModuleLayoutTest,<相关Test> test

# 全量后端 + Node 桥接测试
mvn -B -Dstyle.color=never \
  -Dfengmotion.data-dir=./target/dev-check/data \
  -Dfengmotion.workspace-root=./target/dev-check/projects \
  -Dfengmotion.retrieval.enabled=false \
  -Dfengmotion.retrieval.embedding.api-key= test
node --test src/test/*.test.mjs
```

不要在同一 checkout 并发运行多个 Maven 实例（测试库复用 `target/`）。

## 3. 后端文档同步落点

改完后端代码、宣告完成前，按改动面同步以下文档，再在仓库根目录跑 `node scripts/verify-docs-sync.mjs --working-tree`：

- 实质功能 / 修复 / 回归结论 → 更新 [../PROGRESS.md](../PROGRESS.md) 与 [docs/当前实现状态.md](docs/当前实现状态.md)，用户可见项记入 [../CHANGELOG.md](../CHANGELOG.md) `## 未发布`；涉及路线图项更新 [../ROADMAP.md](../ROADMAP.md)。
- 专项核验或故障注入台账 → 写入 `backend/docs/audits/YYYY-MM-DD-<主题>.md` 并在 [docs/README.md](docs/README.md) 登记入口。
- HTTP 接口、DTO、错误码或状态机变化 → 同步 [../frontend/docs/contracts/](../frontend/docs/contracts/README.md) 对应契约文件。
- 模块包路径或核心链路变化 → 同步 [ARCHITECTURE.md](ARCHITECTURE.md) 与 [SYSTEM_MAP.md](SYSTEM_MAP.md)。
