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

[NOON 横版排版](noon-wide.webp)保留了右侧完整的 9∶16 画面，背景取自同一短片。手机上直接播放竖屏动图。

## 界面实拍

这些截图来自本地运行的开发分支，前端连接各自的 Spring Boot 服务，使用隔离的演示项目。首页[封面](desk.webp)在完整窗口外加入了[字标](../brand/fengmotion-lockup.png)和[品牌蓝](../../../frontend/src/styles/brand.css)背景，窗口内的预览、对话和时间线都来自同一次截图。

| 画面 | 分支与操作 |
| --- | --- |
| [工作台全图](workbench.webp) · [画面批注](annotation.webp) · [联动对比](compare.webp) | `feat/workbench-closure`。打开《极光列车》成片，在第 6 秒框选极光。批注只加入了输入框，未发送。对比图是这个项目已有的 v1 和 v3，停在约 5.8 秒。 |
| [触感](workflow.webp) · [浅色](light.webp) · [深色](dark.webp) | `feat/workflow-editor`。进入《潮汐》工作流，打开审片节点，切换主题和窗口尺寸。 |
| [Bot 全图](bot-live.webp) · [分镜任务](bot-task.webp) | `feat/bot-employee`。给《山谷茶园》填写分镜要求，停在分配前的确认页。 |
| [设置全图](settings.webp) · [模型列表](models.webp) | `feat/multi-harness`。打开本机引擎设置。检测结果只代表截图时的环境。 |
