# Frontend Agent 约定

本目录承载 React 19 / TypeScript / Vite 前端。动手前先读仓库根 [AGENTS.md](../AGENTS.md)，开发协作见 [前端开发者协作规范](docs/dev/前端开发者协作规范.md)。视觉与样式以当前源码（`src/styles/{brand,tokens,theme-v3}.css`、`src/index.css`）及用户当次明确指令为准，不维护独立设计文档。

> 作者无前端工程经验，前端高度依赖 AI 生成：**减少自由度 = 提高成功率**。

## 1. 动手前必守硬边界

1. **内容模型只看工作流，不看演示视频**：`public/media/token-full-legacy.mp4` 及 `src/demo/*` 全部是占位演示数据；工作台/工作流显示一律以 `workflow-v0.1.1/`、`src/features/workflow/model/workflowTemplates.ts`、`workflowService.ts` 与真实工作流产物（`contentOutline.ts`）为准，没有结构就只显示「整片」，不编造分镜或缩略图。
2. **分层边界**：通用层（`app/`、`shared/`、`api/`、`features/assets`）禁止引入范式层（「镜」「Shot」）概念与类型；导航声明只写视图清单；依赖方向为 `features/` → `api/` / `shared/`，禁止反向依赖。
3. **样式单一来源**：颜色、主题与数值 token 以 `src/styles/brand.css`、`src/styles/tokens.css`、`src/styles/theme-v3.css` 与 `src/index.css` 为准，`light / dark / tactile` 三主题须同步赋值（触感主题文字/图标强调色走 `var(--acc-fg, var(--acc))`）；不新建平行样式体系或跨页补丁文件，`--brand` 不覆盖 shadcn 的 `--accent`（悬停底色）。
4. **复用现成组件**：通用控件统一使用 `src/shared/ui/`（shadcn/ui）和共享组件（`MenuSelect`、`MediaTransport`、`EmptyState` 等），禁止手写裸 `<button>` / `<select>` / 通用弹层；状态唯一来源为 `src/shared/lib/status.ts`（圆点/标签 + 文字），禁止仅靠颜色表达状态。
5. **排版与视觉**：正文 13px、元数据 11px、最小字号下限 10.5px；数字使用 `tabular-nums`；不做无意义渐变、发光、大面积装饰或统计数字大卡；窄窗（`< lg` / `≤ 960px`）收起侧栏或切右侧抽屉，不硬挤多栏。
6. **交互真实性**：真实能力与演示数据必须显式区分，不伪造 Agent 推理、渲染或版本对比；一次聚焦一个明确视图/主题，不顺带重绘其他已确认界面；`public/replica/` 仅修过渡问题，不新增功能。
7. **全局通知定位规范**：纯操作响应/反馈弹窗（无待点击动作的 `toast`、`.fx-toast` 等）统一展示在**界面中上方**（`top-center`，位于顶栏下方居中，便于查看响应细节且不遮挡右上角操作栏）；需等待用户点击执行的通知类信息（带 `action` 的 `toast`、跨页悬浮 `NoticeBanner`、桌面更新通知等）统一固定在**界面右下侧**（`bottom-right`）并自动错层避让。
8. **悬浮提示统一规范**：新交互按钮/图标提示优先使用 `HintTooltip`（`src/shared/ui/tooltip.tsx`），禁止依赖浏览器原生灰框；根级 `GlobalTooltipBridge`（`src/app/GlobalTooltipBridge.tsx`）会统一接管全站残留原生 `title` 属性并以 `.fm-tooltip` 三主题样式呈现，确保整站悬浮注释视觉完全一致。

## 2. 验证要求（改完界面必须看截图）

在 `frontend/` 目录下执行：

```bash
npx tsc -b
npm run lint
npm run build
node --test tests/*.test.mjs
```

- 界面/样式改动必须在真实浏览器截图核对（同视口、同主题、关键交互、空态/错误态与窄窗），构建通过不等于视觉达标；无法截图时须写明「未执行」及原因。
- 用预览工具截图时，`preview_snapshot` 必须传 `includeImage: true`，否则只回传尺寸。
- **不出帧兜底**：`preview_snapshot` 连续两次报 `not producing screenshot frames`（如在网页/手机端发起、桌面窗口在后台）时，**禁止重试或直接放弃**，必须立刻改用 `frontend/` 内置的 Playwright 无头浏览器运行 `node scripts/capture-themes.mjs --url <页面地址>`（参考 [assets-capture.mjs](tests/assets-capture.mjs)）生成 `dark / light / tactile` PNG，并用 Read 读图完成核对；仅拿到元数据时不得写「已目视核对」。

## 3. 前端文档同步落点

改完前端实质代码、宣告完成前，必须同步以下文档，并在仓库根目录运行 `node scripts/verify-docs-sync.mjs --working-tree`：

- 实质功能 / 界面打磨 / 修复 → 更新 [../PROGRESS.md](../PROGRESS.md) 与 [docs/dev/开发进度.md](docs/dev/开发进度.md)，用户可见变更记入 [../CHANGELOG.md](../CHANGELOG.md) `## 未发布`；涉及路线图项更新 [../ROADMAP.md](../ROADMAP.md)。
- 消费或变更后端接口 / 字段 → 核对并同步 [docs/contracts/](docs/contracts/README.md) 对应契约。
- 调整 `src/` 目录或模块边界 → 同步 [ARCHITECTURE.md](ARCHITECTURE.md)。
