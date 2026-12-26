# 更多样片与制作记录

[返回 FengMotion](../../../README.md)

这两支 9 秒短片来自使用 Codex 的开发环境，原片均为静音、1280 × 720、30 fps，在隔离后端与本机 Remotion 上导出。

## 深海信号 · Abyss

![深海信号第二版，橙色潜航器穿过水母群，与鲸鱼相遇。](abyss.gif)

任务超时后保留了初稿。人工修正 SVG 场景布局，调整潜航器运动和鲸鱼比例后，第二版出片。

## 日冕观测 · Eclipse

![日冕观测第一版，月球掠过太阳。](eclipse.gif)

单镜头日食动画在第 135 帧达到全食。第一版直接渲染模型写出的工作稿。

## 首页作品

三支成片都用 FengMotion 代码制作。首页使用每支作品的 3 秒静音动图，按原速播放，每秒 12 帧。下表中的原片规格来自创作者，取帧使用压缩副本，时间从片头算起。

| 成片 | 原片 | 取帧副本 | 动图起点 | 单帧 |
| --- | --- | --- | --- | --- |
| [站台](ticket-motion.webp) | 1920 × 1080，6 秒 | 960 × 540 | 0.72 秒 | [2.38 秒](ticket.webp) |
| [NOON](noon-motion.webp) | 1080 × 1920，8 秒 | 540 × 960 | 0.50 秒 | [1.4 秒](noon.webp) |
| [深海回声](echo-motion.webp) | 1920 × 1080，15 秒 | 960 × 540 | 10.40 秒 | [13.8 秒](echo.webp) |

[首页封面](header.webp)取自《深海回声》第 1.6 秒，配合[品牌字标](../brand/fengmotion-lockup.png)排版。[下载](download.svg)与[样片](watch.svg)入口沿用[品牌配色](../../../frontend/src/styles/brand.css)。

## 界面截图

下表中的开发版界面来自 2026-12-26 的隔离项目和界面测试。截图记录当时的界面，不能用来判断 v0.1.3 的安装包功能、引擎可用性或模型授权状态。截图没有拼接或替换工作台里的画面。

| 素材 | 来源与内容 |
| --- | --- |
| [海岸短片](sail.png) | `feat/workbench-closure` 的实时工作台，定位到第 90 帧。日出、白帆和灯塔来自同一工程。 |
| [极光列车](aurora.webp) | 同一分支的实时预览与改稿对话。原截图等尺寸转为 WebP。 |
| [咖啡短片](../screenshots/workbench-coffee.png) | 2026-11-20 的桌面工作台，详见[原始截图说明](../screenshots/README.md)。 |
| [Bot](bot.png) | `feat/bot-employee` 创意编导角色页。首页展示[窄窗上部](bot-detail.png)，链接指向宽屏界面。 |
| [模型设置](engines.png) | `feat/multi-harness` 设置页的界面测试，首页放大[模型列表局部](engines-detail.png)。 |
| [浅色](workflow-light.png) · [深色](workflow-dark.png) · [触感](workflow-tactile.png) | `feat/workflow-editor` 的《潮汐》项目。触感主题展示宽屏工作流，另两张展示窄窗审片面板。 |
