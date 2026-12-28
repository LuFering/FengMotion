# 《环行》拍摄记录

[主 README](../../../README.md) 中的工作台来自 2026-12-27 的 FengMotion 0.2.1 开发源码。拍摄基于 `feat/v0.2.1-integrated` 分支的 `0e1a4b88` 与当时工作区的改动。在 Linux 上用独立数据目录启动 Spring Boot 和 Vite，通过 Chromium 打开工作台，分别切换浅色和深色主题。公开版 v0.1.3 的界面与此不同。

## 同一帧，两次落笔

《环行》是为本次演示编写的本地 Remotion 工程，画幅 1920 × 810，时长 12 秒，帧率 24 fps。播放头停在第 120 帧。点中英文片名，选择「编辑文字」，将 *Rings* 改为 *Orbit*，再点「应用」。

| 画面 | 尺寸 | 内容 |
| :--- | :--- | :--- |
| 工作台 · [浅色](orbit-workbench-light.png) / [深色](orbit-workbench-dark.png) | 1486 × 994 | 应用后，预览与下方文字轨都显示新片名。时间线共 7 轨，可见配乐波形。 |
| 文字编辑 · [浅色](orbit-title-light.png) / [深色](orbit-title-dark.png) | 897 × 555 | 左图截取画布局部。旧片名仍在画面上，编辑框内已填入新片名。 |
| [应用后](orbit-revised.png) | 897 × 555 | 右图取自同一帧、同一位置。两种主题下该区域的截图一致。 |
| [操作实录](orbit-edit.webp) | 1486 × 994 | 工作台局部的连续截屏，按操作间隔合成约 10 秒的无声 WebP。 |

已查验改名前后的工程文件。仅片名文本发生变化，图片与音轨的文件校验值一致。点击「撤销」后源码恢复原状，再次应用得到相同的修改结果。演示没有调用模型，也没有导出 MP4。

## 影像与声音

- 第 5 秒画面取自卡西尼号的 [The Day the Earth Smiled](https://science.nasa.gov/photojournal/the-day-the-earth-smiled/)（PIA17172）。影像署名 NASA/JPL-Caltech/SSI。
- 片头另用了 [Greetings from Saturn](https://science.nasa.gov/resource/greetings-from-saturn/)（PIA08838）。影像署名 NASA/JPL/Space Science Institute。
- 照片的取景、旋转、标题和淡入由示例工程控制，时间线上的音轨为此次演示合成。

## 历史记录

[早期工作台](workbench-coffee.png) 是用户于 2026-11-20 提供的桌面截图，展示 coffee 短片的播放、五段时间线与片段引用。仅作归档，主 README 未引用。
