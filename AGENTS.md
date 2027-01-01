# FengMotion Agent 开发约定

FengMotion 是本地运行的 AI 视频创作桌面应用，由 `backend/`（Java 21 / Spring Boot / SQLite / Remotion 渲染）、`frontend/`（React 19 / TypeScript / Vite）和 `desktop/`（Electron 壳与打包）组成。源码与自动化测试是可执行事实来源，文档负责沉淀规划、进度、契约与边界。

## 0. 最高红线（严禁触碰）

- **严禁通过新增约束、硬编码规则、意图路由或人为分流来优化 AI / 工作流行为**：不得新增超时硬切、调用次数/预算配额、返回体积截断、正则意图判定、关键词强推、强制流程门禁或暗中切换模式等规则。
- **优化只做减法**：聚焦去重复、去矛盾提示词、修真实代码 Bug、提升底层工具与信息质量。

## 1. 按任务范围加载（渐进式）

- 始终先遵守本文件；修改具体子目录时，必须同步读取对应子树约定：
  - `backend/` → [backend/AGENTS.md](backend/AGENTS.md)（复杂后端改动再读 [SYSTEM_MAP.md](backend/SYSTEM_MAP.md) 与 [DEVELOPMENT.md](backend/DEVELOPMENT.md)）
  - `frontend/` → [frontend/AGENTS.md](frontend/AGENTS.md)
  - `desktop/` → [desktop/AGENTS.md](desktop/AGENTS.md)
- 规划或开发工作台界面、对话体验、AI 导演与成片质量相关功能时，先读 [产品体验与创作质量指导书](docs/产品体验与创作质量指导书.md)，遵守其中的创作边界、界面减法原则与明确禁区。
- 子树规则只补充本目录，不重复根文件。用户在当前会话中的明确指令优先于本文件。

## 2. 文档同步铁律（完成定义 / DoD）

**编写或修改实质业务代码后，必须在同一轮工作、同一提交内主动更新对应的项目规划与进度文档。不得只在对话回复里口头总结而不落盘。**

### 代码改动 → 文档落点路由表

| 改动类型 | 必更文档（唯一 Owner） | 写法要点 |
|---|---|---|
| 任何实质功能 / 修复 / 重构 | [PROGRESS.md](PROGRESS.md) | 顶部按日期追加或更新当轮事实；区分「已实现 / 已测试 / 已部署 / 已发布」 |
| 用户可感知的新增 / 变更 / 修复 | [CHANGELOG.md](CHANGELOG.md)（`## 未发布` 段） | 1~3 条简明要点；不修改已发布版本段 |
| 推进或完成路线图条目 | [ROADMAP.md](ROADMAP.md) | 更新勾选 `[x]` 或阶段边界，不虚报验收 |
| 前端功能或界面打磨 | [frontend/docs/dev/开发进度.md](frontend/docs/dev/开发进度.md) | 同步前端模块表与最近验证记录 |
| 后端能力 / 基线 / 架构变化 | [backend/docs/当前实现状态.md](backend/docs/当前实现状态.md) | 同步概览与日期；专项核验沉淀到 `backend/docs/audits/YYYY-MM-DD-*.md` |
| HTTP 接口 / DTO / 错误码 / 状态 | [frontend/docs/contracts/](frontend/docs/contracts/README.md) | 同步对应域契约，标明规划与已实现差异 |
| 目录结构 / 模块职责调整 | [backend/ARCHITECTURE.md](backend/ARCHITECTURE.md) / [frontend/ARCHITECTURE.md](frontend/ARCHITECTURE.md) | 保持代码地图与源码一致 |
| 重要架构 / 流程 / 方案取舍 | [docs/decisions/](docs/decisions/README.md) | 新增 `YYYY-MM-DD-<主题>.md` 并更新索引；不写推理流水账 |

### 免除条件（Trivial 豁免）

- 仅修改注释、typo、格式、纯单元测试补充或纯文档调整，可免除更新 `PROGRESS.md` / `CHANGELOG.md`。
- 免除不可静默发生：交付摘要中须写明「文档同步：免除（原因）」，提交时在 commit message 中加 `[skip-doc-check]`。

## 3. 证据与状态口径

- 汇报与文档只使用四个状态词，不得拔高：**已通过**（实际执行命令并看到通过输出）、**已查验**（人工核对代码/页面）、**未执行**（未运行并写原因）、**推断**（基于代码阅读，非实测）。
- 严格区分四个状态：**源码已改** ≠ **已测试** ≠ **本机已部署/安装** ≠ **已公开发布**。
- 文档与代码禁止硬编码本机绝对路径、个人用户名、密钥、Token 或真实用户数据。

## 4. 收尾门禁与交付摘要

结束实质代码任务前，在仓库根目录执行文档与契约校验，并连同对应端编译/测试一起确认通过：

```bash
node scripts/verify-docs-sync.mjs --working-tree
```

每次代码任务结束，在回复末尾给出简明交付摘要，方便其他 AI 与开发者接手：

```text
改动摘要：<改了什么、涉及模块>
规划/文档更新：<实际更新的文档路径；免除则写明原因>
验证结果：<实际执行的命令 + 状态词>
未验证边界：<未测场景或环境限制>
部署状态：<仅源码 / 本机服务已更新 / 桌面安装已更新 / 未发布>
```

