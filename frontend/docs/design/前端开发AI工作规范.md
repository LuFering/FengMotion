# 前端开发 AI 工作规范

> 基线：FengMotion v0.2.0（`feat/ui-v0.2.0`，2026-12-19）。
> 动手前须同步阅读 [统一设计系统](design-system.md)、[设计原则与已确认界面](前端设计原则与已确认界面.md) 和 [开发者协作规范](../dev/前端开发者协作规范.md)。用户当次明确指令优先。

## 开始前

1. 确认仓库、目标分支、提交与工作区；不将未合并分支当 `main`，不覆盖用户无关改动。
2. 阅读目标组件、样式、数据来源与邻近已确认界面；所有颜色、字阶、圆角、状态与快捷键严格以 [统一设计系统](design-system.md) 与 `src/styles/{brand,tokens,theme-v3}.css`、`src/shared/lib/status.ts`、`src/shared/navigation/shortcuts.ts` 为准。
3. 明确本功能的用户任务、第一眼焦点、主要动作与目标对象；梳理默认、有内容、执行中、空态、错误态及不可用态。
4. 明确主次，避免将信息清单机械转化为卡片清单；不为一个需求顺带重绘未要求改动的已确认区域。

## 设计与实现

- 优先复用 `src/shared/ui/` 与共享组件（`MenuSelect`、`MediaTransport`、`EmptyState`、`LoadingState`、`ErrorState`、`STATUS_ICON`）；不新建平行样式体系或跨页补丁文件。
- 工作台画面优先；过程状态可折叠，主结果与下一步前置；文案简洁直白，删除无决策价值的常驻说明，但保留影响决定的演示、错误与「未接入」提示。
- 不伪造 Agent 推理、工具调用、渲染进度、轨道分段、版本或对比数据；修改范围和引用必须与实际请求同源。
- 补齐键盘、`:focus-visible`（统一 `outline` 聚焦环）、hover、disabled（隐藏态按钮同步 `pointer-events: none`）、IME 输入法守卫、长文本、窄窗与 `light / dark / tactile` 三主题适配；状态禁止仅靠颜色表达。

## 验收与交付

1. 在 `frontend/` 执行 `npx tsc -b`、`npm run lint`、`npm run build` 与 `node --test tests/*.test.mjs`；只报告实际结果。
2. 在真实浏览器或 Playwright 无头浏览器截取同视口、同主题（`light / dark / tactile`）、关键交互、空态/错误态与窄窗图并逐张目视核对；构建通过不等于视觉达标。无法截图须明确标「未执行」及原因。
3. 实际操作核心交互与键盘路径；检查对齐、文字层级、对比度（尤其 `tactile` 主题 `--acc-fg`）、溢出与邻近页面回归。
4. 实质代码改动同步更新 `PROGRESS.md`、`CHANGELOG.md`（`## 未发布`）与 `frontend/docs/dev/开发进度.md`，并在仓库根运行 `node scripts/verify-docs-sync.mjs --working-tree`。
5. 禁止把候选实现擅自标为已确认，也不在 `frontend/docs/design/` 堆放单次过程文档（重要裁决沉淀至 `docs/decisions/`）。
