/**
 * Electron 打包配置（electron-builder）。
 *
 * <p>设计要点：把后端 jar 与裁剪过的 JRE 作为 extraResources 放进安装包，
 * 用户装上就能用 —— 不需要自己装 Java，也不需要开终端跑后端。</p>
 *
 * <p>与现有 install-desktop.mjs 的关系：那个是「本机开发安装」（复用系统 Electron，
 * 增量 rsync）；这份配置产出的是「可分发的安装包」（自带运行时，能给别人用）。
 * 两者并存，不互相替代。</p>
 */
import { existsSync } from 'node:fs'
import path from 'node:path'

export default {
  appId: 'com.fengmotion.desktop',
  productName: 'FengMotion',
  directories: {
    // 打包前先跑 prepare-backend-resources.mjs 把 jar 与 JRE 放到 electron/resources
    output: 'release',
    buildResources: 'build',
  },
  // 只打包壳代码与前端产物；源码、脚本、node_modules 里无关的部分都排除
  files: [
    'electron/build/**/*',
    { from: '../frontend/dist', to: 'dist', filter: ['**/*'] },
    'package.json',
    '!**/*.map',
  ],
  extraResources: [
    // 后端运行时：主进程按 resources/jre 与 resources/backend 查找（见 electron/backend.ts）
    { from: 'electron/resources/jre', to: 'jre' },
    { from: 'electron/resources/backend', to: 'backend' },
    /* Remotion 渲染工程与运行依赖。不加这条时，打包应用能理解用户要求，
       但一渲染就报 renderer_unavailable —— 实测确认过。
       @remotion/bundler 与 renderer 只是传递依赖，不会被自动收进 asar，
       所以由 prepare-backend-resources.mjs 显式拷到 electron/resources/remotion。 */
    { from: 'electron/resources/remotion', to: 'remotion' },
    { from: 'electron/resources/live-preview', to: 'live-preview' },
    /* workflow-v0.1.2 创作底座工具。缺了它，后端定位不到 workflow 目录，
       界面的「建立创作上下文」会直接报 workflow_unavailable。
       这些工具是零依赖 .mjs，只需随包带上，不需要额外装依赖。 */
    { from: 'electron/resources/workflow-v0.1.2', to: 'workflow-v0.1.2' },
    /* 特效库原始源码（含垫片与贴图）。render-fx-preview.mjs 在打包态找 resources/fx-sources，
       缺了它特效卡片预览视频与导入 TSX 的静帧都出不来。 */
    { from: 'electron/resources/fx-sources', to: 'fx-sources' },
    /* 能力库原文（供检索与原文阅读）。CI 无外部仓库目录时允许缺省，避免阻塞跨平台安装包构建。 */
    ...(existsSync(path.resolve('electron', 'resources', 'capabilities'))
      ? [{ from: 'electron/resources/capabilities', to: 'capabilities' }]
      : []),
    // ffmpeg/ffprobe：素材缩略图与音视频元数据。缺了不影响导入，但没有缩略图。
    { from: 'electron/resources/ffmpeg', to: 'ffmpeg' },
    /* 本地离线转写工具（口播逐字字幕）。node_modules 同样被排除，由 afterPack 补拷。
       模型不在这里：首次使用时由后端下载到数据目录。 */
    { from: 'electron/resources/asr', to: 'asr' },
  ],
  /* electron-builder 无论如何都会排除 node_modules（它假定依赖由自己管理），
     但 remotion/node_modules 是给渲染脚本用的、不参与打包期依赖解析。
     所以用 afterPack 在打包完成后直接拷进去 —— 不跟它的排除规则较劲。 */
  afterPack: async (context) => {
    const { cpSync, existsSync } = await import('node:fs')
    const path = await import('node:path')
    const from = path.resolve('electron', 'resources', 'remotion', 'node_modules')
    const resourcesDir = context.electronPlatformName === 'darwin'
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
      : path.join(context.appOutDir, 'resources')
    const to = path.join(resourcesDir, 'remotion', 'node_modules')
    if (!existsSync(from)) {
      console.warn('[afterPack] 未找到 remotion 运行依赖，渲染可能不可用：' + from)
      return
    }
    cpSync(from, to, { recursive: true })
    console.log('[afterPack] 已复制 remotion 运行依赖 -> ' + to)
    // 转写工具的 sherpa-onnx 原生依赖：缺了后端如实标「转写工具依赖未安装」，不影响其它功能
    const asrFrom = path.resolve('electron', 'resources', 'asr', 'node_modules')
    const asrTo = path.join(resourcesDir, 'asr', 'node_modules')
    if (existsSync(asrFrom)) {
      cpSync(asrFrom, asrTo, { recursive: true })
      console.log('[afterPack] 已复制转写工具依赖 -> ' + asrTo)
    } else {
      console.warn('[afterPack] 未找到转写工具依赖，口播转写将不可用：' + asrFrom)
    }
    // 将前端 dist/capability-assets 复制到 asar 之外的 resources/capability-assets，确保 Java 后端能以普通文件系统读取
    const capAssetsFrom = path.resolve('..', 'frontend', 'dist', 'capability-assets')
    const capAssetsTo = path.join(resourcesDir, 'capability-assets')
    if (existsSync(capAssetsFrom)) {
      cpSync(capAssetsFrom, capAssetsTo, { recursive: true })
      console.log('[afterPack] 已复制 capability-assets -> ' + capAssetsTo)
    }
  },
  linux: {
    target: [{ target: 'AppImage', arch: ['x64'] }],
    category: 'AudioVideo',
    icon: 'build/icons',
    // AppImage 走 differential 更新需要固定的 artifact 命名
    artifactName: '${productName}-${version}-${arch}.${ext}',
  },
  win: {
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] },
    ],
    icon: 'build/icon.ico',
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    perMachine: false,
    artifactName: '${productName}-${version}-win-${arch}-setup.${ext}',
  },
  portable: {
    artifactName: '${productName}-${version}-win-${arch}-portable.${ext}',
  },
  mac: {
    // 不写死单一 arch，按当前 macOS Runner 原生架构打包，确保内嵌 JRE 与 Remotion 二进制架构一致
    target: ['dmg', 'zip'],
    category: 'public.app-category.video',
    icon: 'build/icons/512x512.png',
    identity: null,
    artifactName: '${productName}-${version}-mac-${arch}.${ext}',
  },
  dmg: {
    artifactName: '${productName}-${version}-mac-${arch}.${ext}',
  },
  // 更新源：GitHub Releases。
  // publish 只声明「更新从哪里取」，不上传 —— 上传由 npm run release 显式触发，
  // 避免本地打包时误发布。
  publish: [
    {
      provider: 'github',
      owner: 'LuFering',
      repo: 'FengMotion',
    },
  ],
  // 差分更新：AppImage 支持 blockmap 增量，只下载变化的块而不是整包
  generateUpdatesFilesForAllChannels: false,
  compression: 'maximum',
}
