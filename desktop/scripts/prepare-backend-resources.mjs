/**
 * 准备打包资源：把后端 jar 与精简 JRE 放到 electron-builder 期望的位置。
 *
 * <p>为什么单独一个脚本而不是写进 electron-builder 配置：这两件事都需要先"构建"
 * （Maven 打包、jlink 裁剪运行时），electron-builder 的 files/extraResources
 * 只能拷贝已存在的文件，不能驱动构建。</p>
 *
 * <p>JRE 用 jlink 裁剪：完整 JDK 约 300MB，而 Spring Boot + SQLite 只需要
 * java.base、java.sql、java.naming、java.management、jdk.unsupported 等几个模块，
 * 裁剪后约 50-60MB。随包分发不裁剪会让安装包大一倍以上。</p>
 *
 * 用法：
 *   node scripts/prepare-backend-resources.mjs
 */

import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(import.meta.dirname, '..')
/* 单仓两目录：后端在同级的 backend/。合仓前这里是 ../FengMotion-backend，
   目录改名后这条路径失效，打包会以 ENOENT 失败（cwd 不存在时 mvn 也报 ENOENT，
   很容易误判成「mvn 没装」）。 */
const backendDir = path.resolve(repoRoot, '..', 'backend')
const outRoot = path.join(repoRoot, 'electron', 'resources')
const jreDir = path.join(outRoot, 'jre')
const backendOut = path.join(outRoot, 'backend')
/* Remotion 渲染工程与它的运行依赖。
   为什么不依赖 electron-builder 自动收 node_modules：@remotion/bundler 与
   @remotion/renderer 只是 desktop 的传递依赖，没写进 dependencies，
   electron-builder 不会打包 —— 实测发现打包应用里渲染直接失败，
   报「找不到 Remotion 渲染工程」。所以显式拷进 resources。 */
const remotionSrc = path.resolve(repoRoot, '..', 'backend', 'remotion')
const remotionOut = path.join(outRoot, 'remotion')
const remotionModulesOut = path.join(remotionOut, 'node_modules')
/* workflow-v0.1.2 创作底座工具：agent 的创作上下文初始化工具在这里。
   不随包带上的话，打包应用里后端找不到 workflow 目录，
   「建立创作上下文」直接失败 —— 开发态能跑不代表安装态能跑。 */
const workflowSrc = path.resolve(repoRoot, '..', 'frontend', 'workflow-v0.1.2')
const workflowOut = path.join(outRoot, 'workflow-v0.1.2')
/* ffmpeg / ffprobe：缩略图抽帧与音视频元数据探测。
   不随包带上的话，打包应用里素材页全是占位图标、时长显示「未知」——
   导入不会失败（后端有降级），但体验会明显退化，所以要一起带。

   注意：本机 ffmpeg 是**动态链接**的（依赖 160+ 个 .so）。只拷二进制在别的机器上
   会因缺库而启动失败，因此把 libav / libsw 系列一并放进 ffmpeg/lib，并在启动脚本里
   通过 LD_LIBRARY_PATH 指过去。这不是通用解法 —— 目标机 glibc 版本过旧仍可能起不来，
   那种情况下的表现是「没有缩略图」，不是崩溃，已由后端降级路径兜住。 */
const ffmpegOut = path.join(outRoot, 'ffmpeg')
/* @remotion/google-fonts：特效库 remotion-scenes/src/common/fonts.ts 引用它。
   预览脚本对它不加别名、靠 node_modules 解析；运行依赖里缺了它，
   特效预览是全部场景一起 bundle 的，一个模块找不到就整批失败。版本与 Remotion 同步。 */
/* 动效组件包 kit v2 直接 import 的 @remotion 包：captions（字幕分页）、media-utils（音频可视化，传递依赖 mediabunny）。
   漏装时用了 kit v2 的项目在最终渲染、截帧自检与实时预览里全部编译失败。版本与 Remotion 同步；
   新增前须确认前端 package.json 已声明（开发态三处打包靠 frontend/node_modules 解析）。 */
const KIT_RUNTIME_PACKAGES = ['@remotion/captions', '@remotion/media-utils']
const REMOTION_RUNTIME_PACKAGES = ['@remotion/bundler', '@remotion/renderer', '@remotion/player', 'remotion', '@remotion/google-fonts',
  ...KIT_RUNTIME_PACKAGES]
const PREVIEW_RUNTIME_PACKAGES = ['esbuild', '@babel/core', '@babel/parser', 'react', 'react-dom']
/* 原生 React/GSAP 产品影片保留真实组件与 CSS，编辑后仍需按源技能重建。
   esbuild、React/ReactDOM 由 PREVIEW_RUNTIME_PACKAGES 提供；这里补 Tailwind 编译/扫描、
   组件 imports 与 CSS imports（shadcn 只用 tailwind.css、Geist 为本地字体）。
   不复制产品/技能源码进 kit；包版本从 frontend/node_modules 取，避免安装态与开发态漂移。 */
const NATIVE_RUNTIME_PACKAGES = [
  'gsap', 'three', 'simplex-noise', 'roughjs',
  '@tailwindcss/node', '@tailwindcss/oxide', 'tailwindcss',
  'class-variance-authority', 'cn', 'media-icons', 'radix-ui',
  'tw-animate-css', 'shadcn', '@fontsource-variable/geist',
]
const livePreviewSrc = path.resolve(repoRoot, '..', 'frontend', 'live-preview')
const livePreviewOut = path.join(outRoot, 'live-preview')
/* 特效库原始源码：卡片预览视频与导入静帧（render-fx-preview.mjs）都从这里 bundle。
   脚本打包态找 remotion/ 的兄弟目录 fx-sources/，找不到就退回开发态的 frontend/ 路径，
   安装后那条路径不存在 —— 预览面板与导入静帧会全部失败。 */
const fxOriginalSrc = path.resolve(repoRoot, '..', 'frontend', 'src', 'fx-original')
const fxShimsSrc = path.resolve(repoRoot, '..', 'frontend', 'src', 'remotion', 'shims')
const fxTexturesSrc = path.resolve(repoRoot, '..', 'frontend', 'public', 'textures')
const fxSourcesOut = path.join(outRoot, 'fx-sources')
/* 本地离线转写工具（口播逐字字幕）：transcribe.mjs + fetch-models.mjs + sherpa-onnx-node 原生包。
   版本由 backend/tools/asr/package-lock.json 锁定，这里用 npm ci 按锁文件装，不随 desktop 依赖漂移。
   模型（约 500MB）不进安装包：首次需要时由后端下载到数据目录。 */
const asrSrc = path.resolve(repoRoot, '..', 'backend', 'tools', 'asr')
const asrOut = path.join(outRoot, 'asr')
/** 与 desktop 使用的 Remotion 版本保持一致；换版本时这里和 desktop 一起改。 */
const REMOTION_VERSION = '4.0.519'

const IS_WIN = process.platform === 'win32'
const IS_MAC = process.platform === 'darwin'

/** 执行一个命令，失败时抛出可读错误。Windows 下对 .cmd/.bat 自动走 shell。 */
function run(cmd, args, cwd) {
  console.log(`$ ${path.basename(cmd)}`)
  const useShell = IS_WIN && !cmd.toLowerCase().endsWith('.exe')
  const safeCmd = useShell && cmd.includes(' ') ? `"${cmd}"` : cmd
  execFileSync(safeCmd, args, { cwd, stdio: 'inherit', shell: useShell })
}

/** 跨平台查找 PATH 中的可执行文件。 */
function findOnPath(names) {
  const probe = IS_WIN ? 'where' : 'which'
  for (const name of names) {
    try {
      const out = execFileSync(probe, [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      const hit = out.split(/\r?\n/).map((s) => s.trim()).find((p) => p && existsSync(p))
      if (hit) return hit
    } catch {
      // 未命中则继续下一个候选名
    }
  }
  return null
}

/** 获取文件夹总字节数（跨平台替代 `du -sh`）。 */
function dirSizeBytes(dir) {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += dirSizeBytes(full)
    else total += statSync(full).size
  }
  return total
}

/* ── 1. 构建后端 jar ─────────────────────────────────────── */
function buildJar() {
  const localMvn = path.join(process.env.HOME ?? process.env.USERPROFILE ?? '', '.local', 'opt', 'apache-maven-3.9.9', 'bin', IS_WIN ? 'mvn.cmd' : 'mvn')
  const mvnCmd = process.env.FENGMOTION_MVN
    || (existsSync(localMvn) ? localMvn : null)
    || findOnPath(IS_WIN ? ['mvn.cmd', 'mvn'] : ['mvn'])
    || (IS_WIN ? 'mvn.cmd' : 'mvn')

  console.log('\n[1/8] 构建后端 jar')
  run(mvnCmd, ['-q', 'package', '-DskipTests'], backendDir)

  const target = path.join(backendDir, 'target')
  const jar = readdirSync(target)
    .filter((f) => f.endsWith('.jar') && !f.endsWith('.original'))
    .map((f) => path.join(target, f))
    // 有多个时取最大的（可执行 jar 含依赖，体积明显大于 .original 之外的其它产物）
    .sort((a, b) => statSync(b).size - statSync(a).size)[0]

  if (!jar) throw new Error('没有找到后端 jar，请确认 mvn package 成功')

  rmSync(backendOut, { recursive: true, force: true })
  mkdirSync(backendOut, { recursive: true })
  // 固定名字：electron/backend.ts 按 fengmotion-server.jar 查找，
  // 不跟随 Maven 的版本号命名，避免版本一变就要同步改代码
  cpSync(jar, path.join(backendOut, 'fengmotion-server.jar'))
  console.log(`  已复制 ${path.basename(jar)} → backend/fengmotion-server.jar`)
}

/* ── 2. 裁剪 JRE ─────────────────────────────────────────── */
function resolveJavaHome() {
  if (process.env.JAVA_HOME && existsSync(process.env.JAVA_HOME)) return process.env.JAVA_HOME
  const bin = findOnPath(IS_WIN ? ['java.exe'] : ['java'])
  if (!bin) throw new Error('未找到 Java 21')
  return path.dirname(path.dirname(realpathSync(bin)))
}

export function buildJre(javaHome = resolveJavaHome(), output = jreDir) {
  // 仅资源脚本自己的固定输出允许重建。调用方给出的测试目录必须尚不存在。
  if (output !== jreDir && existsSync(output)) throw new Error('运行时目标已存在')
  const java = path.join('bin', IS_WIN ? 'java.exe' : 'java')
  if (!existsSync(path.join(javaHome, java)) ||
      !/^JAVA_VERSION="21[."]/m.test(readFileSync(path.join(javaHome, 'release'), 'utf8'))) {
    throw new Error('需要完整 Java 21 运行时')
  }
  const jlink = path.join(javaHome, 'bin', IS_WIN ? 'jlink.exe' : 'jlink')
  if (!existsSync(jlink)) {
    console.warn('[2/8] 未找到 jlink，回退复制 Java 21 运行时')
    const root = realpathSync(javaHome)
    if (!existsSync(path.join(root, 'lib', 'modules'))) throw new Error('Java 运行时缺少模块')
    if (output === jreDir) rmSync(jreDir, { recursive: true, force: true })
    mkdirSync(output, { recursive: true })
    for (const entry of ['bin', 'lib', 'conf', 'legal', 'release']) {
      const source = path.join(root, entry)
      if (existsSync(source)) cpSync(source, path.join(output, entry), {
        recursive: true, dereference: true,
        filter(file) {
          if (!realpathSync(file).startsWith(root + path.sep)) throw new Error('运行时含外部链接，请使用独立发行版')
          return true
        },
      })
    }
    return
  }
  console.log('[2/8] 裁剪 Java 21 运行时')
  /* 模块清单来自实际运行需要：
     · java.base/java.logging     —— Spring 基础
     · java.sql/java.naming       —— JDBC 与 SQLite（数据源用 JNDI 名字解析）
     · java.management            —— Spring Boot 的指标与 JMX 探测
     · jdk.unsupported            —— 反射/Unsafe，Spring 与若干库依赖
     · java.desktop               —— 字体与图片解码（若不裁剪掉，处理图片会报错）
     · java.instrument            —— Spring AOP 的部分路径
     · jdk.crypto.ec              —— HTTPS（GitHub Releases 检查更新用 TLS） */
  /* 模块清单不能靠猜：漏一个就是启动时 NoClassDefFoundError。
     以下清单由实际启动验证得出 —— 初版漏了 java.security.jgss，
     Tomcat 初始化认证链路立刻失败（org.ietf.jgss.GSSException 找不到）。 */
  const modules = [
    'java.base',            // 语言核心
    'java.logging',         // JUL，Spring 日志桥接
    'java.sql',             // JDBC
    'java.naming',          // JNDI，数据源名解析
    'java.management',      // JMX，Spring Boot 指标
    'java.instrument',      // Spring AOP 部分路径
    'java.desktop',         // 字体/图片解码
    'java.security.jgss',   // Tomcat 认证链路（缺了会 NoClassDefFoundError）
    'java.security.sasl',   // 同上，认证协议族
    'jdk.unsupported',      // Unsafe/反射，Spring 与多个库依赖
    'jdk.crypto.ec',        // TLS 椭圆曲线（检查更新走 HTTPS）
    /* java.net.http —— 语义检索调 DashScope 用的 HttpClient。
       漏了它在安装态是启动即失败：EmbeddingProvider 构造时 NoClassDefFoundError，
       整个后端起不来。开发态用完整 JDK 永远发现不了，只能靠安装验证。 */
    'java.net.http',
  ].join(',')

  // jlink 要求输出目录不存在：它自己会创建。先删干净，不要预建。
  if (output === jreDir) rmSync(jreDir, { recursive: true, force: true })

  run(jlink, [
    '--add-modules', modules,
    '--strip-debug',
    '--no-man-pages',
    '--no-header-files',
    '--compress=zip-6',
    '--output', path.resolve(output),
  ], repoRoot)
}

/** 可独立核验运行依赖清单，不执行 Maven、资源复制或安装。 */
export function createRemotionRuntimePackage(frontendModules = path.resolve(repoRoot, '..', 'frontend', 'node_modules')) {
  return {
    name: 'fengmotion-remotion-runtime',
    private: true,
    version: '0.0.0',
    dependencies: {
      ...Object.fromEntries(REMOTION_RUNTIME_PACKAGES.map((name) => [name, REMOTION_VERSION])),
      // 旧工程仍可能引用它。前端已移除该包，沿用移除前锁文件的精确版本。
      '@untitledui/icons': '0.0.23',
      ...Object.fromEntries([...PREVIEW_RUNTIME_PACKAGES, ...NATIVE_RUNTIME_PACKAGES].map((name) => {
        const manifest = path.join(frontendModules, name, 'package.json')
        const { version } = JSON.parse(readFileSync(manifest, 'utf8'))
        if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\da-z.-]+)?(?:\+[\da-z.-]+)?$/i.test(version)) {
          throw new Error(`前端依赖 ${name} 缺少精确版本：${manifest}`)
        }
        return [name, version]
      })),
    },
  }
}

/* ── 3. Remotion 渲染工程 ─────────────────────────────────── */
function buildRemotion() {
  console.log('\n[3/8] 打包 Remotion 渲染工程')

  /* 只拷 render.mjs 与 src/：.cache 与 .remotion 是本机构建缓存和下载的
     Chromium，几百 MB，且换机器后无效。 */
  rmSync(remotionOut, { recursive: true, force: true })
  mkdirSync(remotionOut, { recursive: true })
  /* 渲染脚本有三个，必须一起带上：
       render.mjs         内置 Film + scenes props
       render-shared.mjs  两者共用流程（依赖解析、可写临时目录、浏览器、输出协议）
       render-project.mjs 项目工程（agent 写的源码）
     只拷 render.mjs 时，开发态因为就在仓库里所以能跑，安装后才报
     renderer_unavailable —— 实测踩到过。改用目录扫描，以后再加脚本不必回来改清单。 */
  for (const file of readdirSync(remotionSrc)) {
    if (file.endsWith('.mjs')) {
      cpSync(path.join(remotionSrc, file), path.join(remotionOut, file))
    }
  }
  cpSync(path.join(remotionSrc, 'src'), path.join(remotionOut, 'src'), { recursive: true })
  /* 动效组件包 @fengmotion/kit（kit/resolve.mjs + kit/vN/*.tsx）：项目源码 import 它，
     最终渲染、截帧自检与实时预览都从这里解析；漏拷会让用了 kit 的项目全部编译失败。 */
  cpSync(path.join(remotionSrc, 'kit'), path.join(remotionOut, 'kit'), { recursive: true })

  /* 依赖用 npm install 装一份完整的，而不是从 desktop/node_modules 逐个拷。
     原因：@remotion/bundler 自身还有大量传递依赖（@remotion/studio-shared、
     esbuild、react 等），手工列举必然漏 —— 实测漏了 studio-shared，
     打包应用渲染报 Cannot find module。unpacked 测试能过是因为它蹭到了
     desktop/node_modules 的完整依赖树，AppImage 里是隔离的，不会侥幸。
     版本锁在这里，避免随 desktop 依赖漂移。 */
  const pkgJson = createRemotionRuntimePackage()
  writeFileSync(path.join(remotionOut, 'package.json'), JSON.stringify(pkgJson, null, 2) + '\n')
  console.log(`  安装运行依赖：${Object.entries(pkgJson.dependencies).map(([name, version]) => `${name}@${version}`).join(', ')}`)
  if (process.env.npm_execpath && existsSync(process.env.npm_execpath)) {
    run(process.execPath, [process.env.npm_execpath, 'install', '--omit=dev', '--no-audit', '--no-fund'], remotionOut)
  } else {
    run(IS_WIN ? 'npm.cmd' : 'npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], remotionOut)
  }

  const pkgCount = existsSync(remotionModulesOut) ? readdirSync(remotionModulesOut).length : 0
  if (pkgCount === 0) {
    throw new Error(`Remotion 运行依赖安装失败：${remotionModulesOut} 为空`)
  }
  console.log(`  render.mjs + src/ 已复制，运行依赖已安装（顶层包 ${pkgCount} 个）`)
  if (!existsSync(path.join(livePreviewSrc, 'server.mjs'))) throw new Error('缺少实时预览脚本')
  rmSync(livePreviewOut, { recursive: true, force: true })
  cpSync(livePreviewSrc, livePreviewOut, { recursive: true })
}

/* ── 4. workflow-v0.1.2 创作底座工具 ──────────────────────────────── */
function buildWorkflowTools() {
  console.log('\n[4/8] 打包 workflow-v0.1.2 创作底座工具')

  if (!existsSync(workflowSrc)) {
    throw new Error(`找不到 workflow-v0.1.2 目录：${workflowSrc}`)
  }
  rmSync(workflowOut, { recursive: true, force: true })
  /* 只拷工具、模板与说明，不拷 examples（那是校验用的夹具，
     既不参与创作也不该被当成默认题材）。 */
  cpSync(workflowSrc, workflowOut, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}examples${path.sep}`)
      && !src.endsWith(`${path.sep}examples`),
  })
  const initTool = path.join(workflowOut, 'prompt-first', 'tools', 'init-project.mjs')
  if (!existsSync(initTool)) {
    throw new Error(`workflow-v0.1.2 缺少 init-project 工具：${initTool}`)
  }
  console.log('  工具与模板已复制（不含 examples 夹具）')
}

/* ── 5. 特效库原始源码（卡片预览视频与导入静帧）──────────── */
function buildFxSources() {
  console.log('\n[5/8] 打包特效库原始源码')
  for (const dir of [fxOriginalSrc, fxShimsSrc, fxTexturesSrc]) {
    if (!existsSync(dir)) throw new Error(`找不到特效源码目录：${dir}`)
  }
  rmSync(fxSourcesOut, { recursive: true, force: true })
  mkdirSync(path.join(fxSourcesOut, 'public'), { recursive: true })
  /* 布局与 render-fx-preview.mjs 的 locateSources() 一一对应：
       fx-sources/video-shotcraft、remotion-scenes ← frontend/src/fx-original/*
       fx-sources/shims                            ← frontend/src/remotion/shims（three / motion-blur 垫片）
       fx-sources/public/textures                  ← frontend/public/textures（staticFile 引用）
     源码内的相对引用都不越出 fx-original，整份拷走不会断。 */
  for (const entry of readdirSync(fxOriginalSrc)) {
    cpSync(path.join(fxOriginalSrc, entry), path.join(fxSourcesOut, entry), { recursive: true })
  }
  cpSync(fxShimsSrc, path.join(fxSourcesOut, 'shims'), { recursive: true })
  cpSync(fxTexturesSrc, path.join(fxSourcesOut, 'public', 'textures'), { recursive: true })
  console.log(`  特效源码、垫片与贴图已复制（${(dirSizeBytes(fxSourcesOut) / 1024 / 1024).toFixed(1)} MB）`)
  const knowledgeSrc=process.env.FENGMOTION_CAPABILITIES_DIR || path.resolve(repoRoot,'..','..','capabilities')
  const knowledgeOut=path.join(outRoot,'capabilities')
  if(!existsSync(knowledgeSrc)){
    if(process.env.CI==='true'||process.env.FENGMOTION_ALLOW_MISSING_CAPABILITIES==='1'){
      rmSync(knowledgeOut,{recursive:true,force:true})
      console.warn('  ⚠ 未找到外部能力库原文目录，跳过 capabilities 打包（特效源码与内置检索仍可用）')
    }else{
      throw new Error('缺少能力库原文；设置 FENGMOTION_CAPABILITIES_DIR 后再准备完整安装资源')
    }
  }else{
    rmSync(knowledgeOut,{recursive:true,force:true})
    cpSync(knowledgeSrc,knowledgeOut,{recursive:true,filter:(source)=>!path.relative(knowledgeSrc,source).split(path.sep).some(part=>['.git','node_modules','.cache'].includes(part))})
    console.log('  检索用的组件、动画和风格原文已复制')
  }
}

/* ── 6. ffmpeg（缩略图与元数据）─────────────────────────── */
function buildFfmpeg() {
  console.log('\n[6/8] 打包 ffmpeg')

  const exe = IS_WIN ? '.exe' : ''
  const envFfmpeg = process.env.FENGMOTION_FFMPEG_BIN
  const candidates = IS_WIN
    ? []
    : IS_MAC
      ? ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']
      : ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']
  const ffmpegBin = (envFfmpeg && existsSync(envFfmpeg) ? envFfmpeg : null)
    ?? candidates.find((p) => existsSync(p))
    ?? findOnPath(IS_WIN ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg'])
  if (!ffmpegBin) {
    /* 缺 ffmpeg 不阻断打包：后端在找不到 ffmpeg 时仍能导入素材，
       只是没有缩略图、时长显示「未知」。这比让整个安装包打不出来要好。 */
    console.warn('  ⚠ 未找到 ffmpeg，打包应用将没有素材缩略图（导入仍可用）')
    return
  }
  const envFfprobe = process.env.FENGMOTION_FFPROBE_BIN
  const siblingFfprobe = path.join(path.dirname(ffmpegBin), `ffprobe${exe}`)
  const ffprobeBin = (envFfprobe && existsSync(envFfprobe) ? envFfprobe : null)
    ?? (existsSync(siblingFfprobe) ? siblingFfprobe : null)
    ?? findOnPath(IS_WIN ? ['ffprobe.exe', 'ffprobe'] : ['ffprobe'])

  rmSync(ffmpegOut, { recursive: true, force: true })
  mkdirSync(ffmpegOut, { recursive: true })
  copyFileSync(ffmpegBin, path.join(ffmpegOut, `ffmpeg${exe}`))
  if (ffprobeBin && existsSync(ffprobeBin)) copyFileSync(ffprobeBin, path.join(ffmpegOut, `ffprobe${exe}`))

  if (IS_WIN) {
    // Windows 若使用 shared 构建，把同目录 .dll 一并放到 ffmpeg.exe 旁边
    let dllCount = 0
    for (const file of readdirSync(path.dirname(ffmpegBin))) {
      if (file.toLowerCase().endsWith('.dll')) {
        copyFileSync(path.join(path.dirname(ffmpegBin), file), path.join(ffmpegOut, file))
        dllCount += 1
      }
    }
    console.log(`  已复制 ffmpeg.exe${ffprobeBin ? ' + ffprobe.exe' : ''}${dllCount > 0 ? ` 与 ${dllCount} 个 DLL` : ''}`)
    return
  }

  if (IS_MAC) {
    // 确保可执行权限；CI 下优先通过 FENGMOTION_FFMPEG_BIN 传入静态二进制
    execFileSync('chmod', ['+x', path.join(ffmpegOut, 'ffmpeg')])
    if (ffprobeBin && existsSync(ffprobeBin)) execFileSync('chmod', ['+x', path.join(ffmpegOut, 'ffprobe')])
    console.log(`  已复制 macOS ffmpeg${ffprobeBin ? ' + ffprobe' : ''}`)
    return
  }

  /* Linux 动态库：把 ffmpeg 依赖的 libav / libsw 系列一起带上。
     用 ldd 列出真实依赖，只取解码/容器相关的那几个（其余的 libc、libz 等在目标机都有）。 */
  const libDir = path.join(ffmpegOut, 'lib')
  mkdirSync(libDir, { recursive: true })
  let copied = 0
  try {
    const ldd = execFileSync('ldd', [ffmpegBin], { encoding: 'utf8' })
    for (const line of ldd.split('\n')) {
      const m = line.match(/(lib(?:av|sw)[a-z0-9]*\.so[^\s]*)\s+=>\s+(\/\S+)/)
      if (!m) continue
      /* 必须 copyFileSync 而不是 cpSync：系统里的 libavcodec.so.63 是符号链接，
         cpSync 会把**绝对路径的链接**拷进去，安装包里只剩一条指向 /usr/lib/... 的
         死链 —— 目标机没有那个文件，等于没带库。 */
      copyFileSync(m[2], path.join(libDir, m[1]))
      copied += 1
    }
  } catch (err) {
    console.warn('  ⚠ 读取 ffmpeg 动态依赖失败，缩略图在目标机可能不可用：' + err.message)
  }
  const stillLinks = readdirSync(libDir).filter((f) => {
    try {
      return statSync(path.join(libDir, f)).size === 0
    } catch {
      return true
    }
  })
  if (stillLinks.length > 0) {
    throw new Error(`以下库复制成了空文件或死链，安装包里会失效：${stillLinks.join(', ')}`)
  }
  console.log(`  ffmpeg 与 ${copied} 个 libav/libsw 库已复制`)
}

/* ── 7. 本地转写工具 ───────────────────────────────────────── */
function buildAsrTool() {
  console.log('\n[7/8] 打包本地转写工具')
  if (!existsSync(path.join(asrSrc, 'package-lock.json'))) throw new Error(`找不到转写工具锁文件：${asrSrc}`)
  rmSync(asrOut, { recursive: true, force: true })
  mkdirSync(asrOut, { recursive: true })
  // 只拷脚本与清单：test/ 与本机 node_modules 不进包，依赖按锁文件重装（原生包分平台）
  for (const file of readdirSync(asrSrc)) {
    if (file.endsWith('.mjs') || file === 'package.json' || file === 'package-lock.json') {
      cpSync(path.join(asrSrc, file), path.join(asrOut, file))
    }
  }
  const args = ['ci', '--omit=dev', '--no-audit', '--no-fund']
  if (process.env.npm_execpath && existsSync(process.env.npm_execpath)) {
    run(process.execPath, [process.env.npm_execpath, ...args], asrOut)
  } else {
    run(IS_WIN ? 'npm.cmd' : 'npm', args, asrOut)
  }
}

/* ── 8. 校验 ─────────────────────────────────────────────── */
function verify() {
  console.log('\n[8/8] 校验产物')
  const exe = IS_WIN ? '.exe' : ''
  const java = path.join(jreDir, 'bin', `java${exe}`)
  const jar = path.join(backendOut, 'fengmotion-server.jar')
  if (!existsSync(java)) throw new Error(`JRE 缺少 java 可执行文件：${java}`)
  if (!existsSync(jar)) throw new Error(`后端 jar 缺失：${jar}`)

  // `-version` 输出到 stderr，execFileSync 只返回 stdout；`--version`（JDK 9+）输出到 stdout
  const version = execFileSync(java, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  console.log('  JRE:', version.split('\n')[0])
  console.log('  jar:', (statSync(jar).size / 1024 / 1024).toFixed(1) + ' MB')

  console.log('  JRE 体积:', (dirSizeBytes(jreDir) / 1024 / 1024).toFixed(1) + ' MB')

  for (const file of ['render.mjs', 'render-shared.mjs', 'render-project.mjs', 'review.mjs', 'timeline.mjs', 'clip-path.mjs', 'sequence-window.mjs', 'shot-assembly.mjs', 'inspect-source-target.mjs', 'stills-budget.mjs',
    'kit/resolve.mjs', 'kit/v1/index.ts', 'kit/v2/index.ts', 'kit/v2/fonts/NotoSansSC-Regular.subset.woff2']) {
    if (!existsSync(path.join(remotionOut, file))) {
      throw new Error(`缺少渲染脚本：${file}（项目工程渲染会失败）`)
    }
  }
  const renderScript = path.join(remotionOut, 'render.mjs')
  const entry = path.join(remotionOut, 'src', 'index.tsx')
  if (!existsSync(renderScript)) throw new Error(`缺少 Remotion 渲染脚本：${renderScript}`)
  if (!existsSync(entry)) throw new Error(`缺少 Remotion 工程入口：${entry}`)
  for (const pkg of [...REMOTION_RUNTIME_PACKAGES, ...PREVIEW_RUNTIME_PACKAGES, ...NATIVE_RUNTIME_PACKAGES]) {
    if (!existsSync(path.join(remotionModulesOut, pkg))) {
      throw new Error(`缺少 Remotion 运行依赖：${pkg}`)
    }
  }
  /* 传递依赖也必须抽查：它们是「打包后渲染失败」的真实原因，
     只检查两个顶层包会漏掉整类问题。 */
  for (const pkg of ['@remotion/studio-shared', '@remotion/studio', 'mediabunny']) {
    if (!existsSync(path.join(remotionModulesOut, pkg))) {
      throw new Error(`缺少 Remotion 传递依赖：${pkg}`)
    }
  }
  console.log('  Remotion 工程与依赖: 就绪')
  for (const file of ['server.mjs', 'annotate.mjs', 'source-edit.mjs', 'source-write-guard.mjs', 'harness/entry.tsx']) {
    if (!existsSync(path.join(livePreviewOut, file))) throw new Error(`缺少实时预览文件：${file}`)
  }

  const initTool = path.join(workflowOut, 'prompt-first', 'tools', 'init-project.mjs')
  if (!existsSync(initTool)) throw new Error(`缺少 workflow-v0.1.2 init-project：${initTool}`)
  console.log('  workflow-v0.1.2 工具: 就绪')

  for (const rel of ['video-shotcraft/scene-map.json', 'remotion-scenes/src/scenes', 'remotion-scenes/src/common',
    'shims/three-mock.ts', 'shims/motion-blur-mock.ts', 'public/textures/live']) {
    if (!existsSync(path.join(fxSourcesOut, rel))) throw new Error(`缺少特效源码：fx-sources/${rel}（特效卡片预览会失败）`)
  }
  console.log('  特效库源码: 就绪')

  /* 转写工具缺了不影响创作（后端如实标「转写工具缺失」），但口播字幕会失去时间依据，这里当错误处理。 */
  for (const rel of ['transcribe.mjs', 'fetch-models.mjs', 'lib.mjs', 'node_modules/sherpa-onnx-node/package.json', 'node_modules/undici/package.json']) {
    if (!existsSync(path.join(asrOut, rel))) throw new Error(`缺少转写工具文件：asr/${rel}`)
  }
  console.log('  转写工具: 就绪（模型首次使用时下载）')

  /* 内置工作流随 jar 分发：zip 中央目录里文件名不压缩，直接在字节里找即可，
     不依赖 jar / unzip 命令（Windows 打包机上通常没有）。缺了不会报错，只是技能清单里少了内置技能。 */
  const jarBytes = readFileSync(jar)
  const builtinDirs = ['fm-prompt-first', 'fm-promo-video', 'fm-music-video', 'fm-talking-video', 'fm-cinema-3d']
  for (const dir of builtinDirs) {
    if (!jarBytes.includes(Buffer.from(`builtin-skills/${dir}/SKILL.md`))) {
      throw new Error(`后端 jar 缺少内置技能：builtin-skills/${dir}/SKILL.md（检查 backend/pom.xml 的 resources 配置）`)
    }
  }
  console.log(`  内置技能: ${builtinDirs.length} 套已打进 jar`)

  const ffmpegBin = path.join(ffmpegOut, `ffmpeg${exe}`)
  if (existsSync(ffmpegBin)) {
    try {
      const v = execFileSync(ffmpegBin, ['-version'], { encoding: 'utf8' })
      console.log('  ffmpeg:', v.split('\n')[0])
    } catch {
      console.warn('  ⚠ ffmpeg 已复制但无法执行，缩略图将不可用')
    }
  } else {
    console.warn('  ⚠ 未打包 ffmpeg（缩略图不可用，导入仍可用）')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildJar()
  buildJre()
  buildRemotion()
  buildWorkflowTools()
  buildFxSources()
  buildFfmpeg()
  buildAsrTool()
  verify()
  console.log('\n打包资源已就绪：electron/resources/')
}
