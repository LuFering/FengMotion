# 原生渲染缓存与运行资源专项核验

日期：2026-11-28。范围仅平台 `remotion/render-shared.mjs` 的缓存回退与既有原生桥契约查验；未改真实影片源码，未操作项目业务数据，未重启运行服务。

## 已查验的失败证据

- 相关真实制作 rollout 中，工作副本沙箱已启用网络。首个失败是全局 `remotion-bundle/.tmp-*` 创建时报 `ENOENT`；原实现仅对缓存根 `mkdir` 做回退，实际打包暂存目录创建在该保护之外。
- 制作 Agent 显式指定可写缓存后成功得到多帧截图，末段底层 Chromium 截图失败。当前依赖 Remotion 4.0.519 的 `screenshot-task.js` 将任何包含 `Unable to capture screenshot` 的 CDP 错误改写为“Chrome ran out of memory or disk space”，该文案本身不能证明 RAM 或磁盘耗尽。
- 正式出片的33秒等待来自 `seek-to-frame.js` 的默认30秒 readiness 加3秒余量。超时后的 delayRender句柄读取也失败时只剩外层超时，不能仅按该文案认定影片代码错误。
- 当时机器 swap接近用尽，`/tmp` 为tmpfs且剩余不足2GiB。Remotion媒体渲染工作目录、浏览器profile都使用 `os.tmpdir()`；历史测试占用移到磁盘后，主代理实测tmpfs剩余约4.9GiB、swap剩余约3GiB。没有杀用户进程，也没有调整最终输出尺寸或帧率。

## 源码改动

- 保持普通平台的全局缓存默认值。进入缓存前以排他创建文件检查真实写能力，避免沙箱在缓存根存在时仍无法创建临时子项。
- 只有缓存路径上的存储错误触发一次局部回退，目录为本次渲染副本的 `.cache/fengmotion-render`；局部缓存也不可用时才沿用无缓存打包。
- 未解析模块、源码编译错误与缓存路径之外的 `ENOENT` 不回退、不重试。缓存哈希跳过与工程复制相同的缓存/依赖目录，防止局部fallback缓存使自己的内容键变化。
- 未修改 `NativeFilm`、bridge的ready条件或原生页面的绘制逻辑，未放宽CSP与沙箱权限。

## 已通过与已查验

1. `node --test backend/src/test/render-cache.test.mjs backend/src/test/native-static-server.test.mjs`：2项已通过。缓存测试包含不可用全局路径回退、局部缓存复用、暂存 `ENOENT` 回退、源码编译错误与源码 `ENOENT` 不重试；静态服务测试覆盖CORS边界、路径/链接拒绝与媒体Range。
2. 实际45秒React/GSAP宣传工程只读复制 `src/`、`public/` 到技术fixture。0、675、1349帧在原1920×1080和仅调整fixture画布的640×360分别已通过，默认并发1。首/中/尾PNG已查验，包含真实产品组件和末尾Logo，无假黑或静态替代。
3. 主代理反馈真实UI对同一份此前失败源码单次重试已通过，产出v1：45秒、1920×1080、30fps，渲染耗时243755ms。操作发生在历史tmpfs释放与平台cache修复之后，两因素的因果没有单独分离。

技术证据留在工作区隔离验收目录的 `r10/evidence/promo-render-diagnostic/`，不打包进仓库或桌面资源。首轮原尺寸图位于 `qa/passes/platform-three-frame/`，640图位于 `qa/passes/platform-three-frame-640/`。

## 已查验的实时预览边界与未执行项

- 正式bundle和live-preview均以 `/public/native/...` 提供项目静态资源；NativeFilm采用同一base/CSP/fetch代理，public文件响应允许CORS，API不开放。未发现两条路径之间的静态URL硬错误。
- live-preview主Player之外，既有LayerSampler会再挂一份完整项目Thumbnail并采样最多450点；原生影片因此会多初始化一份屏幕外的opaque iframe，宿主又不能读取其中DOM。重复初始化与隐藏rAF可能影响资源及ready时限，当前为代码查验与推断，前端由主代理继续处理，未用假ready绕过。
- 诊断结束时没有本子任务残留的渲染浏览器；大headless进程已按父树核对属于另一项活动UI预览，未触碰。
- Maven、完整后端/前端回归、服务启动停止、桌面安装、跨平台与公开发布均未执行，原因是此任务限定定向修复并保留活动制作任务。正式整片由主代理真实UI操作，本子任务没有调用业务出片API。
