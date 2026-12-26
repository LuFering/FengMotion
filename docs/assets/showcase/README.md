# 首页素材记录

[返回 FengMotion](../../../README.md)

## 界面截图

下表中的开发版界面来自 2026-12-26 的隔离项目和界面测试。截图记录当时的界面，不能用来判断 v0.1.3 的安装包功能、引擎可用性或模型授权状态。截图没有拼接或替换工作台里的画面。

| 素材 | 来源与内容 |
| --- | --- |
| [海岸短片](sail.png) | `feat/workbench-closure` 的实时工作台，定位到第 90 帧。日出、白帆和灯塔来自同一工程。 |
| [极光列车](aurora.webp) | 同一分支的成片与改稿记录。原截图等尺寸转为 WebP。 |
| [咖啡短片](../screenshots/workbench-coffee.png) | 2026-11-20 的桌面工作台，详见[原始截图说明](../screenshots/README.md)。 |
| [Bot](bot.png) | `feat/bot-employee` 角色页测试中的创意编导及分镜脚本任务。 |
| [模型设置](engines.png) | `feat/multi-harness` 设置页的界面测试，使用测试配置展示多引擎选择。 |
| [浅色](workflow-light.png) · [深色](workflow-dark.png) · [触感](workflow-tactile.png) | `feat/workflow-editor` 的月升动画项目，展示撰写分镜和制作动画两个步骤。 |

## 横屏与竖屏成片

[首页动态画廊](films.gif)取自三支用 FengMotion 代码制作的真实成片。按原始画幅并排展示，每支节选 3 秒，未改变播放速度。GIF 为静音预览，每秒 8 帧。下表列出原片规格与实际取帧所用预览副本的分辨率，时间均从片头算起。

| 成片 | 原片 | 副本 | 动图起点 | 封面时间 |
| --- | --- | --- | --- | --- |
| [深海回声](echo.webp) | 1920 × 1080，15 秒 | 960 × 540 | 10.65 秒 | 13.8 秒 |
| [站台动画](ticket.webp) | 1920 × 1080，6 秒 | 960 × 540 | 0.72 秒 | 2.38 秒 |
| [NOON 饮料短片](noon.webp) | 1080 × 1920，8 秒 | 540 × 960 | 0.60 秒 | 1.4 秒 |

## 工程样片导出

两支原片均为 1280 × 720、30 fps、9 秒、无声的 H.264 视频，在隔离后端与本机 Remotion 上导出。首页 GIF 直接由 MP4 缩放并降帧得到，保留完整时长。原始视频未随仓库分发。

- [深海信号 · Abyss](abyss.gif) 为第二版。初稿在任务超时后保留，经人工修正 SVG 场景布局、潜航器运动和鲸鱼比例后出片。
- [日冕观测 · Eclipse](eclipse.gif) 为第一版。单镜头日食动画在第 135 帧达到全食，直接渲染模型写出的工作稿。

两支样片都使用开发环境的 Codex 引擎。以下命令在原片目录中运行，需要 FFmpeg。替换首页样片时，请同步更新来源、版本与尺寸。

```bash
for name in abyss eclipse; do
  ffmpeg -i "${name^}.mp4" -filter_complex \
    'fps=7,scale=352:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=112[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle' \
    -loop 0 "$name.gif"
done
```

## 品牌

[页首横幅](header.webp)沿用仓库的[品牌字标](../brand/fengmotion-lockup.png)，两侧为装饰线条。[下载按钮](download.svg)使用[品牌蓝](../../../frontend/src/styles/brand.css) `#3B8CF8`。两者只用于导航与品牌展示。
