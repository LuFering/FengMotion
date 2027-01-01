/**
 * 后端进程管理：随桌面应用一起启动 Spring Boot 后端。
 *
 * <p><strong>为什么由壳来管</strong>：把后端打进应用后，用户不该再自己开终端跑
 * `mvn spring-boot:run`。壳负责启动它、等它就绪、退出时收掉它 —— 应用关掉后
 * 不该留一个占着端口的 Java 进程。</p>
 *
 * <p><strong>Java 从哪来</strong>：应用自带 JRE（随包分发），所以不依赖用户机器上
 * 装没装 Java。开发态（未打包）优先用 `JAVA_HOME` 或系统 `java`，方便直接跑源码。</p>
 *
 * <p><strong>端口</strong>：优先 8080，被占用则向系统要一个空闲端口。硬编码会让
 * 「端口冲突」直接变成「应用打不开」，而用户完全无法自己解决。</p>
 */

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, constants, lstatSync, renameSync, openSync, closeSync, readdirSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { applyPathEntries, planHarnessLaunch } from './harness-cli'

/** JAVA_OPTS 仅拆分参数和引号，不经 shell 求值。 */
export function javaOptions(packaged: boolean, env: NodeJS.ProcessEnv): string[] {
  const custom = (env.JAVA_OPTS?.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [])
    .map(arg => arg.replace(/["']/g, ''))
  if (!packaged) return custom
  const xmx = env.FENGMOTION_JAVA_XMX?.trim() ?? ''
  const defaults = [
    custom.some(arg => /^-XX:\+Use\w+GC$/.test(arg)) ? '' : '-XX:+UseG1GC',
    custom.some(arg => /^(-Xms|-XX:InitialHeapSize=)/.test(arg)) ? '' : '-Xms64m',
    custom.some(arg => /^(-Xmx|-XX:MaxHeapSize=)/.test(arg)) ? '' :
      '-Xmx' + (/^[1-9]\d*[mMgG]$/.test(xmx) ? xmx : '512m'),
    custom.some(arg => arg.startsWith('-XX:MaxMetaspaceSize=')) ? '' : '-XX:MaxMetaspaceSize=192m',
    custom.some(arg => /^-XX:[+-]ExitOnOutOfMemoryError$/.test(arg)) ? '' : '-XX:+ExitOnOutOfMemoryError',
  ]
  return [...defaults.filter(Boolean), ...custom]
}

export function openBackendLog(file: string): number {
  const current = lstatSync(file, { throwIfNoEntry: false })
  if (current && (!current.isFile() || current.nlink !== 1)) throw new Error('后端日志路径无效')
  if (current && current.size >= 10 * 1024 * 1024) renameSync(file, file + '.1')
  return openSync(file, constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600)
}

/** 跨平台按进程树/进程组终止后端及其衍生的 Remotion / Node / Chromium / DSH 子进程，杜绝退出残留孤儿。 */
function killProcessTree(child: ChildProcess, signal: 'SIGTERM' | 'SIGKILL'): void {
  const pid = child.pid
  if (!pid) return
  if (process.platform === 'win32') {
    if (signal === 'SIGKILL') {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => undefined)
      return
    }
    try { child.kill(signal) } catch { /* 进程可能已退出 */ }
    return
  }
  try {
    process.kill(-pid, signal)
  } catch {
    try { child.kill(signal) } catch { /* 进程可能已退出 */ }
  }
}

/** 后端进程句柄与它实际监听的地址。 */
export interface BackendHandle {
  /** 实际使用的端口 */
  readonly port: number
  /** 前端的 API 基址，例如 http://127.0.0.1:8080/api */
  readonly apiBase: string
  /** 停止后端（幂等） */
  stop(): Promise<void>
  /** 是否仍在运行 */
  alive(): boolean
}

/** 启动参数。 */
export interface StartOptions {
  /** 仅控制启动阶段，启动成功后由句柄负责停止进程树。 */
  signal?: AbortSignal
  launch?: { args: string[]; env: NodeJS.ProcessEnv; proxyPort?: number }
  /** 应用资源根目录（打包后是 process.resourcesPath，开发态是仓库根） */
  resourcesRoot: string
  /** 用户数据目录：数据库与附件都放这里 */
  dataDir: string
  /** 日志文件路径；空则丢弃输出 */
  logFile?: string
  /** 是否是打包后的应用（决定是否用 Electron 自带 Chromium 作为渲染浏览器） */
  packaged?: boolean
  /** 后端在运行中意外退出时通知主进程触发自恢复 */
  onUnexpectedExit?: (code: number | null, signal: NodeJS.Signals | null) => void
}

/**
 * 找一个空闲端口。
 *
 * @param preferred 期望端口；被占用时退回系统分配的临时端口
 * @returns 可用端口号
 */
async function findFreePort(preferred: number): Promise<number> {
  const tryPort = (port: number) =>
    new Promise<boolean>((resolve) => {
      const server = net.createServer()
      server.once('error', () => resolve(false))
      server.once('listening', () => server.close(() => resolve(true)))
      server.listen(port, '127.0.0.1')
    })

  if (await tryPort(preferred)) return preferred
  // 期望端口不可用：让系统分配一个，避免应用完全打不开
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0
      server.close(() => resolve(port))
    })
  })
}

/**
 * 定位可执行文件：打包态用自带 JRE 与 jar，开发态退回系统 java + 源码。
 *
 * @param resourcesRoot 资源根目录
 * @returns java 可执行文件与 jar 路径；找不到 jar 时 jar 为 null
 */
function locateRuntime(resourcesRoot: string): { java: string; jar: string | null } {
  const bundledJava = path.join(resourcesRoot, 'jre', 'bin', process.platform === 'win32' ? 'java.exe' : 'java')

  /* jar 的候选路径分两种形态：
     · 打包态：resources/backend/fengmotion-server.jar（由打包脚本改名拷入）
     · 开发态：后端 Maven 的 target/*.jar（文件名带版本号，需要按目录找）
     逐个探测，取第一个存在的 —— 硬编码单一路径会让开发态永远起不来。 */
  const candidates = [
    path.join(resourcesRoot, 'backend', 'fengmotion-server.jar'),
    path.join(resourcesRoot, 'fengmotion-server.jar'),
    /* 开发态 resourcesRoot 指向后端仓库根，jar 在 target/ 下（文件名带版本号）。
       下面那段 readdirSync 会把它找出来。 */
    path.join(resourcesRoot, 'target', 'fengmotion-server.jar'),
  ]
  // 开发态：target/ 下的 jar 文件名带版本号，需要按目录扫描
  for (const dir of [resourcesRoot, path.join(resourcesRoot, 'target')]) {
    try {
      const entries = readdirSync(dir).filter(
        (f) => f.endsWith('.jar') && !f.endsWith('.original'),
      )
      for (const f of entries) candidates.push(path.join(dir, f))
    } catch { /* 目录不存在就算了 */ }
  }

  const jar = candidates.find((p) => existsSync(p)) ?? null

  const java = existsSync(bundledJava)
    ? bundledJava
    : (process.env.JAVA_HOME
        ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
        : 'java')

  return { java, jar }
}

/**
 * 轮询后端健康检查，直到就绪或超时。
 *
 * @param apiBase API 基址
 * @param timeoutMs 超时毫秒
 * @returns 是否在超时前就绪
 */
export async function waitForHealthy(apiBase: string, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  while (!deadline.aborted) {
    try {
      const res = await fetch(`${apiBase}/health`, {
        signal: AbortSignal.any([deadline, AbortSignal.timeout(1200)]),
        redirect: 'error',
      })
      if (res.ok) {
        const body = await res.json() as { status?: string }
        if (body?.status === 'ok' || body?.status === 'degraded') return !deadline.aborted
      } else await res.body?.cancel()
    } catch {
      // 还没起来，继续等
    }
    await delay(250, undefined, { signal: deadline }).catch(() => {})
  }
  return false
}

/**
 * 启动后端。
 *
 * @param options 启动参数
 * @returns 后端句柄；jar 不存在或启动失败时返回 null，由启动页提示退出
 */
export async function startBackend(options: StartOptions): Promise<BackendHandle | null> {
  const { java, jar } = locateRuntime(options.resourcesRoot)
  if (jar === null) {
    console.warn('[backend] 未找到后端 jar')
    return null
  }

  mkdirSync(options.dataDir, { recursive: true })
  const port = await findFreePort(8080)
  if (options.signal?.aborted) return null
  const apiBase = `http://127.0.0.1:${port}/api`

  /* 日志写到数据目录而不是继承 stdout：打包后的应用没有终端，
     继承的输出会丢失，出问题时完全无从排查。 */
  let logFd: number | undefined
  if (options.logFile) {
    try {
      logFd = openBackendLog(options.logFile)
    } catch {
      logFd = undefined
    }
  }

  /* Remotion 渲染工程与依赖：打包态在 resources/remotion，
     开发态直接指后端仓库里的那份（避免拷来拷去）。
     不传的话后端只能按 user.dir 猜，打包后必然猜不到 —— 实测会报
     renderer_unavailable「找不到 Remotion 渲染工程」。 */
  const remotionDir = path.join(options.resourcesRoot, 'remotion')
  const remotionModules = path.join(remotionDir, 'node_modules')
  const remotionArgs: string[] = []
  const livePreviewDir = options.packaged
    ? path.join(options.resourcesRoot, 'live-preview')
    : [path.join(options.resourcesRoot, 'live-preview'),
       path.resolve(options.resourcesRoot, '..', 'frontend', 'live-preview')]
      .find((directory) => existsSync(path.join(directory, 'server.mjs')))
  if (livePreviewDir) remotionArgs.push(`--fengmotion.live-preview.project-dir=${livePreviewDir}`)
  if (existsSync(path.join(remotionDir, 'render.mjs'))) {
    remotionArgs.push(`--fengmotion.remotion.project-dir=${remotionDir}`)
    if (existsSync(remotionModules)) {
      remotionArgs.push(`--fengmotion.remotion.node-modules=${remotionModules}`)
    } else if (!options.packaged) {
      const developmentModules = path.resolve(options.resourcesRoot, '..', 'frontend', 'node_modules')
      if (existsSync(developmentModules)) remotionArgs.push(`--fengmotion.remotion.node-modules=${developmentModules}`)
    }
  } else {
    // 找不到就明确记一笔：这会让渲染完全不可用，不该静默
    console.warn(`[backend] 未找到 Remotion 工程：${remotionDir}（渲染将不可用）`)
  }

  /* 渲染浏览器：打包态**不指定**，交给 Remotion 自己下载 chrome-headless-shell。
     试过用 process.execPath（Electron 自身）当浏览器 —— 不行：那启动的是
     应用本身，会重跑主进程、抢调试端口，最后报「Timed out while trying to
     connect to the browser」。实测确认。
     而 application.yml 的默认值 /opt/google/chrome/chrome 是开发机路径，
     换台机器不存在，指过去同样会失败。所以打包态明确传空，
     让 Remotion 用它自带的下载与缓存机制 —— 首次渲染慢一次，之后复用。 */
  if (options.packaged) {
    remotionArgs.push('--fengmotion.remotion.browser=')
  }
  /* 浏览器缓存不用指定：Remotion 自己放在 ~/.cache 并跨次复用
     （安装态实测首次 140 秒含下载、第二次 33 秒）。 */

  /* workflow-v0.1.2 创作底座工具：打包态在 resources/workflow-v0.1.2（兼容回退旧的 workflow-v0.1.1），
     开发态在仓库里。不传的话后端只能按 user.dir 猜，安装后必然猜不到，
     「建立创作上下文」会直接报 workflow_unavailable。 */
  const workflowArgs: string[] = []
  const workflowCandidates = [
    path.join(options.resourcesRoot, 'workflow-v0.1.2'),
    path.join(options.resourcesRoot, 'workflow-v0.1.1'),
    path.resolve(__dirname, '..', '..', '..', 'frontend', 'workflow-v0.1.2'),
    path.resolve(__dirname, '..', '..', '..', 'frontend', 'workflow-v0.1.1'),
  ]
  const foundWorkflow = workflowCandidates.find(candidate =>
    existsSync(path.join(candidate, 'prompt-first', 'tools', 'init-project.mjs')))
  if (foundWorkflow) {
    workflowArgs.push(`--fengmotion.workflow.dir=${foundWorkflow}`)
  } else {
    console.warn(`[backend] 未找到 workflow-v0.1.2：${workflowCandidates[0]}（创作上下文将不可用）`)
  }

  /* 引擎 CLI（dsh / codex / claude / opencode）与 Node 依赖的发现。
     application.yml 里写的是裸命令名，依赖服务进程的 PATH。
     但从桌面图标启动时 PATH 通常不含 ~/.local/bin、Homebrew、nvm 等目录（实测确认），
     于是后端找不到引擎，用户看到「未安装」却不知道原因。
     这里只做文件探测：把确实放有引擎命令的常见目录补进 PATH，
     用户显式配置过的引擎保持不动；都没有就如实记一笔，让后端按原逻辑报「未安装」——
     不编一个不存在的路径。 */
  const harness = planHarnessLaunch({ env: process.env })
  for (const note of harness.notes) console.log(note)
  for (const warning of harness.warnings) console.warn(warning)
  const harnessArgs: string[] = [...harness.args]

  /* ffmpeg/ffprobe：素材缩略图与音视频元数据。
     打包后 must 用 resources 里那份 —— 目标机不一定装了 ffmpeg，
     而部署环境（比如别人的 Mac）PATH 里通常没有它。
     找不到就什么都不传，后端退回系统 PATH；再找不到就走失败降级（无缩略图，导入照常）。 */
  const ffmpegArgs: string[] = []
  // 显式构造子进程环境：只在确实要补 PATH 或注入 LD_LIBRARY_PATH 时才改，
  // 其余情况保持继承，避免把外部环境的意外变量带进后端。
  const env: NodeJS.ProcessEnv = applyPathEntries(process.env, harness.pathEntries)
  const ffmpegDir = path.join(options.resourcesRoot, 'ffmpeg')
  const ffmpegBin = path.join(ffmpegDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  const ffprobeBin = path.join(ffmpegDir, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
  if (existsSync(ffmpegBin)) {
    ffmpegArgs.push(`--fengmotion.asset.ffmpeg=${ffmpegBin}`)
    if (existsSync(ffprobeBin)) ffmpegArgs.push(`--fengmotion.asset.ffprobe=${ffprobeBin}`)
    // 动态链接的 ffmpeg 需要指到随包带的 libav 目录，否则目标机缺库起不来。
    const libDir = path.join(ffmpegDir, 'lib')
    if (existsSync(libDir) && process.platform !== 'win32' && process.platform !== 'darwin') {
      const existing = process.env.LD_LIBRARY_PATH
      env.LD_LIBRARY_PATH = existing ? `${libDir}:${existing}` : libDir
    }
  } else {
    console.warn(`[backend] 未找到打包的 ffmpeg：${ffmpegBin}（素材缩略图将不可用）`)
  }

  /* 本地离线转写工具：打包态在 resources/asr，开发态在后端仓库的 tools/asr。
     不传的话后端按 user.dir 猜，安装后猜不到，资源清单会如实写「转写工具缺失」。
     node 沿用 fengmotion.remotion.node；模型由后端按需下载到数据目录。 */
  const asrArgs: string[] = []
  {
    const candidates = [
      path.join(options.resourcesRoot, 'asr'),
      // 开发态 resourcesRoot 就是后端仓库目录（见 main.ts）
      path.join(options.resourcesRoot, 'tools', 'asr'),
    ]
    const found = candidates.find((directory) => existsSync(path.join(directory, 'transcribe.mjs')))
    if (found) asrArgs.push(`--fengmotion.asr.tool-dir=${found}`)
    else console.warn('[backend] 未找到转写工具（口播逐字字幕将不可用）')
  }

  /* 能力库海报（特效库卡片的预览图）由前端 dist/capability-assets 提供，
     但前端把它拼成 /api/capability-assets/... 走后端取。
     不传这个参数，后端就不挂静态映射，所有特效卡片预览变成 404「预览加载失败」。
     打包态 dist 与 resources 是兄弟目录；开发态 dist 在 frontend/dist。 */
  const capabilityAssetsArgs: string[] = []
  // Knowledge source files must accompany the searchable index, not just its poster images.
  const capabilitySourceArgs: string[] = []
  {
    const configured=process.env.FENGMOTION_CAPABILITIES_DIR
    const candidates=[configured,path.join(options.resourcesRoot,'capabilities'),path.resolve(__dirname,'..','..','..','..','capabilities')].filter((p):p is string=>Boolean(p))
    const found=candidates.find(p=>existsSync(p))
    if(found)capabilitySourceArgs.push(`--fengmotion.retrieval.capabilities-dir=${path.resolve(found)}`)
    else console.warn('[backend] 未找到能力库原文，检索原文读取将明确返回不可用')
  }
  {
    const candidates = [
      path.join(options.resourcesRoot, 'capability-assets'),
      path.join(options.resourcesRoot, '..', 'dist', 'capability-assets'),
      path.join(options.resourcesRoot, '..', '..', '..', 'frontend', 'dist', 'capability-assets'),
    ]
    const found = candidates.find((candidate) => existsSync(candidate))
    if (found) {
      capabilityAssetsArgs.push(`--fengmotion.fx.assets-dir=${path.resolve(found)}`)
    } else {
      console.warn('[backend] 未找到 capability-assets，特效库预览图将不可用')
    }
  }

  const overrides = options.launch?.args ?? []
  const overridden = new Set(overrides.map(value => value.split('=', 1)[0]))
  const defaults = [...remotionArgs, ...workflowArgs, ...harnessArgs, ...ffmpegArgs, ...asrArgs]
  const childEnv = { ...env, ...options.launch?.env }
  const child: ChildProcess = spawn(java, [
    ...javaOptions(!!options.packaged, childEnv),
    ...(options.launch?.proxyPort ? ['-Dhttps.proxyHost=127.0.0.1', '-Dhttps.proxyPort=' + options.launch.proxyPort] : []),
    '-jar', jar,
    `--server.port=${port}`,
    `--fengmotion.data-dir=${options.dataDir}`,
    ...capabilityAssetsArgs,
    ...capabilitySourceArgs,
    ...defaults.filter(value => !overridden.has(value.split('=', 1)[0])),
    ...overrides,
  ], {
    // POSIX 下以独立进程组启动，退出/强杀时可用 -pid 一并清掉衍生子进程
    detached: process.platform !== 'win32',
    stdio: ['ignore', logFd ?? 'ignore', logFd ?? 'ignore'],
    windowsHide: true,
    env: childEnv,
  })

  if (logFd !== undefined) closeSync(logFd)

  let stopped = false
  let ready = false
  const exited = new AbortController()
  child.on('error', () => {
    // spawn 失败时没有 pid，也可能永远收不到 exit。
    if (!child.pid) {
      console.error('[backend] 无法启动 Java 进程')
      exited.abort()
    }
  })
  child.once('exit', (code, signal) => {
    exited.abort()
    if (!stopped) {
      console.warn(`[backend] 进程退出 code=${code} signal=${signal}`)
      if (ready) options.onUnexpectedExit?.(code, signal)
    }
  })

  /* 启动窗口给到 180 秒。实测数据：
     · 本地磁盘（unpacked）约 5 秒
     · AppImage 首次挂载运行 30 秒以上，仍在初始化
     原因是 AppImage 是只读 FUSE 镜像，JVM 逐个读取大量 class 比本地磁盘慢一个量级；
     系统页缓存热起来后才接近本地速度。原来给 60 秒，真机首启会被判超时并杀掉后端 ——
     现象是「应用开着但 Agent 一直不可用」，用户无从判断。
     宁可多等，也不要杀掉一个正在正常启动的进程。 */
  const startupTimeoutMs = 180_000
  const stop = async () => {
    if (stopped || exited.signal.aborted) return
    stopped = true
    killProcessTree(child, 'SIGTERM')
    // 给 Spring 时间关闭连接池、刷 SQLite。退出期间也要等到收尾完成再放行壳进程。
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        if (!exited.signal.aborted) killProcessTree(child, 'SIGKILL')
        resolve()
      }, ready ? 5000 : 3000)
      child.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }
  const signal = options.signal ? AbortSignal.any([options.signal, exited.signal]) : exited.signal
  const healthy = await waitForHealthy(apiBase, startupTimeoutMs, signal)
  if (!healthy || signal.aborted) {
    if (!signal.aborted) console.error(`[backend] 启动超时（等待 ${startupTimeoutMs / 1000} 秒），终止进程树`)
    await stop()
    return null
  }
  ready = true
  console.log(`[backend] 就绪于 ${apiBase}`)

  return {
    port,
    apiBase,
    alive: () => !exited.signal.aborted && !stopped,
    stop,
  }
}
