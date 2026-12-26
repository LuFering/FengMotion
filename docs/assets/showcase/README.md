# 深海回声

[返回 FengMotion](../../../README.md)

![水母从深海中浮现，镜头逐渐拉远。](echo-motion.webp)

片头只有一只水母。镜头拉远，更多亮点从暗处游进画面。这里选的是片尾前的 3 秒。

## 成片与取帧

三支短片均用 FengMotion 代码制作。原片规格由创作者提供。动图从压缩副本截取，静音、原速、每秒 12 帧，均长 3 秒。

| 作品 | 原片 | 取帧副本 | 动图起点 | 单帧 |
| --- | --- | --- | --- | --- |
| [站台](ticket-motion.webp) | 1920 × 1080，6 秒 | 960 × 540 | 0.72 秒 | [2.38 秒](ticket.webp) |
| [NOON](noon-motion.webp) | 1080 × 1920，8 秒 | 540 × 960 | 0.50 秒 | [1.4 秒](noon.webp) |
| [深海回声](echo-motion.webp) | 1920 × 1080，15 秒 | 960 × 540 | 10.40 秒 | [13.8 秒](echo.webp) |

## 开发版实拍

截图来自本地运行的前端和 Spring Boot 后端，使用独立的示例工程。首页按阅读环境切换浅色和深色素材。字标、宋体标题、蓝色连线与圆印沿用应用[创作首页](../../../frontend/src/features/home/Home.tsx)的排版。

| 工程 | 操作与素材 |
| --- | --- |
| [日出](sunrise.webp) | 在 `feat/workbench-closure` 打开 5 秒成片，收起控制台并放大预览。从 1.1 秒到 4.3 秒每隔 0.1 秒截取一次完整窗口。每套动图各有 33 帧，[浅色](sunrise-light.webp)与[深色](sunrise-dark.webp)分别拍摄。 |
| [极光列车](train.webp) | 在同一分支打开第三版，停在约 6 秒，框选极光并填写修改意见。[浅色](annotate-light.webp)与[深色](annotate-dark.webp)展示画面局部。批注只加入输入框，未发送。 |
| 潮汐 | 在 `feat/workflow-editor` 打开工作流的审片节点，切换[浅色](canvas-light.webp)、[深色](canvas-dark.webp)和[纸感](canvas-paper.webp)主题。 |
| [Bot 全图](bot-live.webp) · [分镜任务](bot-task.webp) | `feat/bot-employee`。给《山谷茶园》填写分镜要求，停在分配前的确认页。 |
| [设置全图](settings.webp) · [模型列表](models.webp) | `feat/multi-harness`。打开本机引擎设置。检测结果只代表截图时的环境。 |
