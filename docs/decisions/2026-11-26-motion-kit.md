# 动效组件包 @fengmotion/kit 与版本锁定

日期：2026-11-26 · 状态：已采纳
范围：后端 / 桌面端 / 跨端
Owner：backend/remotion/kit/

## 问题

创作 Agent 每次都从零手写数字滚动、柱状图、逐字入场等动效组件。实测结果：

- 自写的数字滚动组件会把数字裁成半个，终值显示错误；
- 同一条片子在「截帧检查 ⇄ 修改」之间循环十几轮，20 分钟以上还没出片。

我们需要一套已经验证过的组件，以固定的导入名提供给项目。它有两个约束：

1. 组件源码放在渲染运行时里，不在项目目录内，所以不进项目源码指纹；
2. 组件包升级后，旧项目重新渲染时画面不能悄悄改变。

## 决策

1. **位置与导入名**：组件以 TSX 源码形式放在 `backend/remotion/kit/vN/`，只依赖 `remotion` 和 `react`。共享运行时里没有 `@remotion/transitions`，转场用 `Sequence` + `interpolate` 自己实现。项目里固定写 `import {…} from '@fengmotion/kit'`。
2. **三处打包共用一份解析约定**：解析逻辑统一在 `kit/resolve.mjs`，三处打包都用它把 `@fengmotion/kit` 解析到项目锁定版本的 `kit/vN/index.ts`：
   - 最终渲染与截帧自检：`render-shared.mjs` 在 webpack 里加 alias；
   - 实时预览：`frontend/live-preview/server.mjs` 用 esbuild 插件，后端传 `--kit-root`，脚本也能按安装态 / 开发态目录自行回退查找；
   - 实时预览的源码标注只处理项目目录，kit 不会被标为可编辑源码。
3. **版本锁定（不可变版本目录 + 项目内记录）**：
   - 每个版本对应一个目录（`kit/v1`、`kit/v2`…），发布后只新增版本，不修改已发布的目录。
   - 项目在 `film.config.json` 里写 `"kit": "v1"` 锁定版本；起步骨架会自动写入当前最新版。没有这个字段的项目固定按 v1 解析，不跟随最新版。
   - 未知版本直接报 `kit_version_unknown`，不会回退到别的版本。
   - 渲染结果的 `dependencies` 里记录 `@fengmotion/kit: vN+<内容哈希前 8 位>`，方便追溯。
   - kit 版本和内容哈希也计入打包缓存键：kit 源码变了，不会命中旧的打包结果。
   - Node 测试锁定 v1 全部源码的 sha256：误改已发布版本会让门禁失败。
4. **`public/` 显式指定**：打包时显式传 `rootDir` 和 `publicDir`，都指向工作副本（即项目的完整拷贝），保证 `staticFile('uploads/x.png')` 在最终出片和截帧自检中取到的都是项目的 `public/`。以前靠 Remotion 按「入口往上最近的 package.json」推断，属于碰巧能用。

## 替代方案

- **出片时把用到的组件快照进项目版本**：可以做到彻底自包含，但要解析 import 图、改写源码，快照还会进入源码指纹，导致「没改工程也算改了」。版本锁定已经能保证重渲染结果不变，实现也简单得多，所以不采用。
- **作为 npm 包装进项目**：违反「项目里不装 node_modules」的约定，版本还会和后端渲染运行时不一致。
- **只在指引里给示例代码让 Agent 复制**：Agent 改写时照样会引入错误，修 bug 也无法统一下发。

## 后果

- 修复 v1 缺陷有两条路：新增 v2，并在起步骨架和指引里切到 v2；或者在决策记录里写明原因和影响后，更新测试里锁定的哈希。
- 桌面打包（`prepare-backend-resources.mjs`）必须拷贝 `kit/`，资源校验会检查 `kit/resolve.mjs` 和 `kit/v1/index.ts`。
- 顺带修复了一个现有缺陷：轨道采集适配器（`timeline.mjs`）原来每次子序列注册都会触发 `setState`。`<Img>` 这类媒体组件每次渲染都会先注销再注册，于是形成死循环，任何 `Img + staticFile` 的工程都会报 React #185，Logo 和上传素材无法上屏。现在改为只在采集签名变化时才更新。

## 验证

- `backend/src/test/motion-kit.test.mjs` 覆盖五项：导入名与版本约定、演示工程用 `--stills` 真实出帧并记录 kit 版本、误导性 `package.json` 下 `staticFile` 仍取项目 `public/`（同时是 #185 的回归用例）、实时预览把 kit 打进包、v1 内容不可变。
- 演示工程 `backend/src/test/kit-demo/` 已逐帧目视查验：16 个关键帧（含 9:16 竖屏）无裁切、无错位，中文显示正常。
