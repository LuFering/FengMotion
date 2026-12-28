import path from 'node:path'
import { packAudioWorker } from './build/packAudioWorker.ts'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

/**
 * Vite 配置。
 *
 * <p><strong>为什么显式 define 环境变量</strong>：Vite 8 只在构建产物里（`isBundled`）
 * 把 `import.meta.env.VITE_*` 静态替换成字面量；dev 模式下这条替换路径不执行，
 * 浏览器拿到的 `import.meta.env` 是空对象。结果就是同一个变量
 * 「npm run build 生效、npm run dev 不生效」——实测确认过：
 * shell 里设了 VITE_TEST_PROBE，dev 下浏览器读不到，Node 侧 loadEnv 却能读到。</p>
 *
 * <p>项目里只有 `src/api/config.ts` 读环境变量（后端地址），
 * 所以这里只注入这一个。用 `loadEnv` 取值而不是 `process.env` 直读，
 * 是为了让 `desktop/.env*` 文件也能生效（loadEnv 会合并两者）。</p>
 *
 * <p>注意：桌面壳运行时会通过 IPC 注入后端地址（`initDesktopApiBase`），
 * 优先级高于这里 —— 打包应用不受本配置影响。</p>
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_')
  const apiBase = env.VITE_FENGMOTION_API_BASE
  /* 开发版专用：后端还没有实时预览接口时，直接连手动起的预览服务（见 frontend/live-preview） */
  const livePreviewUrl = env.VITE_FENGMOTION_LIVE_PREVIEW_URL

  return {
    // 工作树可共享 node_modules，但预构建缓存必须随检出隔离，避免另一测试服务刷新依赖哈希导致504。
    cacheDir: path.resolve(import.meta.dirname, '.vite'),
    plugins: [
      {
        name: 'fx-waves-font-subset',
        enforce: 'pre',
        transform(code, id) {
          // 保持原始场景文件不变；保留全部字重，加载英文和扩展拉丁字符。
          if (!id.replace(/\\/g, '/').endsWith('/fx-original/remotion-scenes/src/common/fonts.ts')) return
          if (!code.includes('loadInter()')) throw new Error('原始字体入口变化，请重新核对预览')
          return code.replace('loadInter()', "loadInter('normal', { subsets: ['latin', 'latin-ext'] })")
        },
      },
      {
        name: 'nonblocking-boot-styles',
        apply: 'build',
        // Vite 8.3 的 preloadOnce 按 href 是否存在去重，失败时仍留下值为 undefined 的键。
        // 只清除失败记录，与 index.html 删除失败链接配合，保留成功缓存和并发共享。
        transform(code, id) {
          if (id !== '\0vite/preload-helper.js') return
          const fixed = code.replace(/seen\[href\] = void 0;(?=\s*throw err;)/, 'delete seen[href];')
          if (fixed === code) this.warn('请核对 Vite 样式重试行为，并运行 interface-loading-ui.mjs')
          return fixed
        },
        // 首屏占位使用内联样式。主样式先下载，加载完成后再启用并挂载 React。
        transformIndexHtml: {
          order: 'post',
          // 只有应用入口安装了切换 media 的启动脚本。独立页面和测试夹具直接启用样式。
          handler: (html, ctx) => ctx.filename === path.resolve(import.meta.dirname, 'index.html')
            ? html.replaceAll('<link rel="stylesheet"', '<link rel="stylesheet" data-boot-style media="print" fetchpriority="high"') : html,
        },
      },
      packAudioWorker(),
      react(), tailwindcss(),
    ],
    build: {
      rolldownOptions: { output: { codeSplitting: {
        includeDependenciesRecursively: false,
        groups: [
          { name: 'react-runtime', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ },
          { name: 'motion', test: /node_modules[\\/](?:motion|framer-motion|motion-dom|motion-utils)[\\/]/ },
        ],
      } } },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
        '@remotion/three': path.resolve(import.meta.dirname, './src/remotion/shims/three-mock.ts'),
        '@react-three/fiber': path.resolve(import.meta.dirname, './src/remotion/shims/three-mock.ts'),
        '@react-three/drei': path.resolve(import.meta.dirname, './src/remotion/shims/three-mock.ts'),
        three: path.resolve(import.meta.dirname, './src/remotion/shims/three-mock.ts'),
        '@remotion/motion-blur': path.resolve(import.meta.dirname, './src/remotion/shims/motion-blur-mock.ts'),
      },
    },
    /* 特效库原始场景（src/fx-original）只在悬停卡片时才动态导入，Vite 启动时扫不到它们的依赖。
       不提前声明的话，第一次悬停才发现 remotion / google-fonts，dev 服务会在运行中重新预构建，
       已发出的旧哈希请求一律 504，204 个 remotion 场景全部显示「原始画面加载失败」。
       @remotion/web-renderer 同理：只在场景编辑器「导出当前帧 / 生成试片视频」时动态导入。 */
    optimizeDeps: {
      entries: ['index.html'],
      include: ['remotion', '@remotion/player', '@remotion/google-fonts/Inter', '@remotion/web-renderer'],
    },
    define: {
      ...(apiBase ? { 'import.meta.env.VITE_FENGMOTION_API_BASE': JSON.stringify(apiBase) } : {}),
      ...(livePreviewUrl ? { 'import.meta.env.VITE_FENGMOTION_LIVE_PREVIEW_URL': JSON.stringify(livePreviewUrl) } : {}),
    },
    // 桌面版：构建产物用相对路径，便于 Electron 以 file:// 加载
    base: './',
  }
})
