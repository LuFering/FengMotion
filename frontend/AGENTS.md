# Frontend Agent 约定

本目录承载 React 19 / TypeScript / Vite 前端。动手前先读仓库根 [AGENTS.md](../AGENTS.md)；界面与交互任务必读 [统一设计系统](docs/design/design-system.md)、[设计原则与已确认界面](docs/design/前端设计原则与已确认界面.md) 与 [前端开发 AI 工作规范](docs/design/前端开发AI工作规范.md)，开发协作见 [前端开发者协作规范](docs/dev/前端开发者协作规范.md)。

> 作者无前端工程经验，前端高度依赖 AI 生成：**减少自由度 = 提高成功率**。

## 1. 动手前必守硬边界

1. **内容模型只看工作流，不看演示视频**：`public/media/token-full-legacy.mp4` 及 `src/demo/*` 全部是占位演示数据；工作台/工作流显示一律以 `workflow-v0.1.1/`、`src/features/workflow/model/workflowTemplates.ts`、`workflowService.ts` 与真实工作流产物（`contentOutline.ts`）为准，没有结构就只显示「整片」，不编造分镜或缩略图。
2. **分层边界**：通用层（`app/`、`shared/`、`api/`、`features/assets`）禁止引入范式层（「镜」「Shot」）概念与类型；导航声明只写视图清单；依赖方向为 `features/` → `api/` / `shared/`，禁止反向依赖。
3. **样式单一来源**：颜色、主题与数值 token 以 `src/styles/brand.css`、`src/styles/tokens.css`、`src/styles/theme-v3.css` 与 `src/index.css` 为准，`light / dark / tactile` 三主题须同步赋值（触感主题文字/图标强调色走 `var(--acc-fg, var(--acc))`）；不新建平行样式体系或跨页补丁文件，`--brand` 不覆盖 shadcn 的 `--accent`（悬停底色）。
4. **复用现成组件**：通用控件统一使用 `src/shared/ui/`（shadcn/ui）和共享组件（`MenuSelect`、`MediaTransport`、`EmptyState` 等），禁止手写裸 `<button>` / `<select>` / 通用弹层；状态唯一来源为 `src/shared/lib/status.ts` + `src/shared/icons/UiIcon.tsx`（实心 `STATUS_ICON`），禁止仅靠颜色表达状态；快捷键唯一来源为 `src/shared/navigation/shortcuts.ts`（`APP_SHORTCUTS`）。
5. **排版与视觉**：正文 13px、元数据 11px、最小字号下限 10.5px；数字使用 `tabular-nums`；编辑衬线体、纸面层级阴影与三主题播控条按 [统一设计系统](docs/design/design-system.md) 边界使用；不做无意义渐变、发光、大面积装饰或统计数字大卡；窄窗（`< lg` / `≤ 960px`）收起侧栏或切右侧抽屉，不硬挤多栏。
6. **交互真实性**：真实能力与演示数据必须显式区分，不伪造 Agent 推理、渲染或版本对比；一次聚焦一个明确视图/主题，不顺带重绘其他已确认界面；`public/replica/` 仅修过渡问题，不新增功能。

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
- 新增设计系统规则、已确认界面或打磨方案 → 更新 `docs/design/` 对应文档。
- 调整 `src/` 目录或模块边界 → 同步 [ARCHITECTURE.md](ARCHITECTURE.md)。
