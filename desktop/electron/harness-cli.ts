/**
 * 引擎 CLI 的发现与启动环境补全（dsh / codex / claude / opencode / agy）。
 *
 * <p><strong>为什么需要</strong>：从桌面图标启动时，应用拿到的 PATH 通常不是终端里的那份 ——
 * macOS 的 GUI 会话只有 `/usr/bin:/bin:/usr/sbin:/sbin`，Linux 的桌面会话往往不含
 * `~/.local/bin`、nvm 或 Homebrew；Windows 资源管理器启动的进程只继承注册表里的 PATH。
 * 于是「终端里 `codex --version` 正常，应用里却显示未安装」。</p>
 *
 * <p><strong>做什么、不做什么</strong>：</p>
 * <ul>
 *   <li>只做文件探测：看命令是否已在 PATH 上；不在时按各平台常见安装目录找同名可执行文件。
 *       不运行任何命令，不联网，不读用户主目录之外的自定义位置。</li>
 *   <li>优先只补 PATH：把确实放有引擎命令的目录追加到后端的 PATH 末尾。追加而不是前置，
 *       已有的命令解析顺序完全不变。找到的命令交给后端按名字解析，与终端行为一致。</li>
 *   <li>显式配置优先：用户已通过环境变量（Spring 宽松绑定）指定了某个引擎的可执行文件时，
 *       不为该引擎传参数、不改它的路径，避免覆盖已配置的值。</li>
 *   <li>仅在 PATH 无法表达时才传 `--fengmotion.harness.*-bin`：Windows 上 npm 的
 *       `.cmd` / `.bat` 包装脚本不能靠 CreateProcess 按名字解析，必须给出完整路径。</li>
 *   <li>安全：候选目录必须是绝对路径、真实目录，POSIX 下须属于当前用户或 root 且不可被他人写入；
 *       路径里的空格原样作为单个参数传递，不做任何引号拼接。</li>
 * </ul>
 *
 * <p>本模块是纯计算，不依赖 Electron，也不产生副作用，便于单独测试。</p>
 */

import { accessSync, constants, existsSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 引擎的规范 ID，与后端 `NativeHarnesses` / 注册表保持一致。 */
export type HarnessId = 'dsh' | 'codex' | 'claude' | 'opencode' | 'agy'

/** 单个引擎 CLI 的登记信息。只运行这里登记的命令，不接受其它来源的可执行命令。 */
export interface HarnessSpec {
  readonly id: HarnessId
  /** 命令名，同时是候选目录下的文件名（Windows 另加扩展名） */
  readonly command: string
  /** `fengmotion.harness.*` 下的属性名，也是启动参数 `--fengmotion.harness.<property>` 的一部分 */
  readonly property: string
  /** 显式配置该引擎可执行文件的环境变量：Spring 宽松绑定的规范写法与旧式下划线写法 */
  readonly envNames: readonly [string, string]
}

/** 已登记的引擎 CLI。顺序即探测与日志顺序。 */
export const HARNESS_CLIS: readonly HarnessSpec[] = [
  { id: 'dsh', command: 'dsh', property: 'bin', envNames: ['FENGMOTION_HARNESS_BIN', 'FENGMOTION_HARNESS_BIN'] },
  { id: 'codex', command: 'codex', property: 'codex-bin', envNames: ['FENGMOTION_HARNESS_CODEXBIN', 'FENGMOTION_HARNESS_CODEX_BIN'] },
  { id: 'claude', command: 'claude', property: 'claude-bin', envNames: ['FENGMOTION_HARNESS_CLAUDEBIN', 'FENGMOTION_HARNESS_CLAUDE_BIN'] },
  { id: 'opencode', command: 'opencode', property: 'opencode-bin', envNames: ['FENGMOTION_HARNESS_OPENCODEBIN', 'FENGMOTION_HARNESS_OPENCODE_BIN'] },
  { id: 'agy', command: 'agy', property: 'agy-bin', envNames: ['FENGMOTION_HARNESS_AGYBIN', 'FENGMOTION_HARNESS_AGY_BIN'] },
]

/** 文件系统探测接口；生产用真实 fs，测试用内存夹具替换。 */
export interface HarnessProbe {
  /** 文件存在且可执行（POSIX 要求有执行位；Windows 只要求是普通文件） */
  isExecutableFile(file: string): boolean
  /** 目录是否存在及其可信度；不存在时返回 null */
  inspectDirectory(dir: string): { readonly trusted: boolean; readonly reason?: string } | null
  /** 列出直接子目录名，用于 nvm 这类按版本分目录的安装位置 */
  subdirectories(parent: string): string[]
}

export interface HarnessLaunchPlan {
  /** 需要传给后端的 `--fengmotion.harness.*-bin` 参数；通常为空 */
  readonly args: readonly string[]
  /** 需要追加到 PATH 末尾的目录，已去重、保序 */
  readonly pathEntries: readonly string[]
  /** 已定位到的可执行文件；显式配置的引擎不在此列 */
  readonly found: Readonly<Partial<Record<HarnessId, string>>>
  /** 用户已显式配置、因而未被改动的引擎 */
  readonly configured: readonly HarnessId[]
  /** PATH 与常见目录里都没有的引擎；不影响其他引擎 */
  readonly missing: readonly HarnessId[]
  /** 定位到的 Node 可执行文件（引擎 CLI 多为 Node 脚本）；未找到为 null */
  readonly node: string | null
  /** 一般信息 */
  readonly notes: readonly string[]
  /** 需要提醒用户的异常 */
  readonly warnings: readonly string[]
}

export interface PlanHarnessOptions {
  /** 继承到的环境变量；不会被修改 */
  readonly env: NodeJS.ProcessEnv
  /** 平台，默认当前平台 */
  readonly platform?: NodeJS.Platform
  /** 用户主目录，默认 os.homedir() */
  readonly home?: string
  /** 文件探测，默认真实文件系统 */
  readonly probe?: HarnessProbe
}

const WINDOWS_PATH_EXTENSIONS: readonly string[] = ['.exe', '.cmd', '.bat']

/** 真实文件系统的探测实现。 */
export const fileSystemProbe: HarnessProbe = {
  isExecutableFile(file: string): boolean {
    try {
      const stats = statSync(file)
      if (!stats.isFile()) return false
      if (process.platform === 'win32') return true
      accessSync(file, constants.X_OK)
      return true
    } catch {
      return false
    }
  },
  inspectDirectory(dir: string) {
    let stats
    try {
      stats = statSync(dir)
    } catch {
      return null
    }
    if (!stats.isDirectory()) return { trusted: false, reason: '不是目录' }
    if (process.platform === 'win32') return { trusted: true }
    const uid = process.getuid?.()
    if (stats.uid !== 0 && (uid === undefined || stats.uid !== uid)) {
      return { trusted: false, reason: '不属于当前用户或 root' }
    }
    if ((stats.mode & 0o002) !== 0) return { trusted: false, reason: '其他用户可写' }
    return { trusted: true }
  },
  subdirectories(parent: string): string[] {
    try {
      return readdirSync(parent, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    } catch {
      return []
    }
  },
}

/** 从 `SPRING_APPLICATION_JSON` 里读取 `fengmotion.harness.*` 的显式配置（支持扁平与嵌套两种写法）。 */
function harnessConfigFromSpringJson(raw: string | undefined): Record<string, string> {
  if (!raw || !raw.includes('harness')) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (parsed === null || typeof parsed !== 'object') return {}
  const result: Record<string, string> = {}
  const flat = parsed as Record<string, unknown>
  const prefix = 'fengmotion.harness.'
  for (const [key, value] of Object.entries(flat)) {
    if (key.startsWith(prefix) && typeof value === 'string') result[key.slice(prefix.length)] = value
  }
  const fengmotion = flat.fengmotion
  if (fengmotion !== null && typeof fengmotion === 'object') {
    const harness = (fengmotion as Record<string, unknown>).harness
    if (harness !== null && typeof harness === 'object') {
      for (const [key, value] of Object.entries(harness as Record<string, unknown>)) {
        if (typeof value === 'string') result[key] = value
      }
    }
  }
  return result
}

/** 用户为该引擎显式指定的可执行文件；未配置返回 undefined。 */
function explicitBin(env: NodeJS.ProcessEnv, spec: HarnessSpec, springJson: Record<string, string>): string | undefined {
  for (const name of spec.envNames) {
    const value = env[name]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  const value = springJson[spec.property]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** 只接受绝对路径：相对路径会随工作目录漂移，等于把探测结果交给启动目录决定。 */
function absolute(value: string | undefined, platform: NodeJS.Platform): string | null {
  if (!value) return null
  const trimmed = value.trim()
  const paths = platform === 'win32' ? path.win32 : path.posix
  if (trimmed === '' || !paths.isAbsolute(trimmed)) return null
  return paths.normalize(trimmed)
}

/** 各平台常见安装目录，按优先级排列。 */
function candidateDirectories(env: NodeJS.ProcessEnv, home: string | null, platform: NodeJS.Platform, probe: HarnessProbe): string[] {
  const dirs: string[] = []
  if (platform === 'win32') {
    const win = path.win32
    const appData = absolute(env.APPDATA, platform)
    const userProfile = absolute(env.USERPROFILE, platform) ?? home
    if (appData) dirs.push(win.join(appData, 'npm'))
    if (userProfile) dirs.push(win.join(userProfile, '.opencode', 'bin'), win.join(userProfile, '.local', 'bin'))
    return dirs
  }
  const posix = path.posix
  const binHome = absolute(env.XDG_BIN_HOME, platform)
  if (binHome) dirs.push(binHome)
  if (home) {
    dirs.push(posix.join(home, '.local', 'bin'), posix.join(home, '.opencode', 'bin'), posix.join(home, '.npm-global', 'bin'))
  }
  dirs.push('/opt/homebrew/bin', '/home/linuxbrew/.linuxbrew/bin', '/usr/local/bin', '/usr/bin', '/opt/npm-global/bin')
  if (home) dirs.push(posix.join(home, '.local', 'share', 'mise', 'shims'), posix.join(home, '.asdf', 'shims'))
  dirs.push(...nvmVersionDirectories(home, platform, probe))
  return dirs
}

/** nvm：`npm -g` 装的命令与 node 本身都落在某个 Node 版本目录下，按版本从新到旧排列；版本目录名形如 v22.1.0。 */
function nvmVersionDirectories(home: string | null, platform: NodeJS.Platform, probe: HarnessProbe): string[] {
  if (!home || platform === 'win32') return []
  const versionsDir = path.posix.join(home, '.nvm', 'versions', 'node')
  const versions = probe.subdirectories(versionsDir)
    .map((name) => ({ name, parts: name.replace(/^v/, '').split('.').map((part) => Number.parseInt(part, 10)) }))
    .filter((version) => version.parts.length > 0 && version.parts.every((part) => Number.isFinite(part)))
    .sort((a, b) => {
      for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i += 1) {
        const difference = (b.parts[i] ?? 0) - (a.parts[i] ?? 0)
        if (difference !== 0) return difference
      }
      return a.name.localeCompare(b.name)
    })
  return versions.map((version) => path.posix.join(versionsDir, version.name, 'bin'))
}

/** Node 可执行文件的常见位置。引擎 CLI 多为 `#!/usr/bin/env node` 脚本，PATH 里没有 node 就起不来。 */
function nodeDirectories(env: NodeJS.ProcessEnv, home: string | null, platform: NodeJS.Platform, probe: HarnessProbe): string[] {
  const dirs: string[] = []
  if (platform === 'win32') {
    const win = path.win32
    for (const value of [env.NVM_SYMLINK, env.ProgramFiles, env.LOCALAPPDATA]) {
      const base = absolute(value, platform)
      if (!base) continue
      dirs.push(base, win.join(base, 'nodejs'), win.join(base, 'Volta', 'bin'))
    }
    return dirs
  }
  if (home) dirs.push(path.posix.join(home, '.volta', 'bin'))
  dirs.push('/opt/homebrew/bin', '/home/linuxbrew/.linuxbrew/bin', '/usr/local/bin', '/usr/bin')
  dirs.push(...nvmVersionDirectories(home, platform, probe))
  return dirs
}

/** 按平台规则把 PATH 拆成有效目录：忽略空段与相对路径。 */
function pathDirectories(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const paths = platform === 'win32' ? path.win32 : path.posix
  const delimiter = paths.delimiter
  return (env.PATH ?? '')
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"|"$/g, ''))
    .map((entry) => absolute(entry, platform))
    .filter((entry): entry is string => entry !== null)
}

/** 在某个目录下按命令名找可执行文件；返回文件路径与扩展名。 */
function executableIn(dir: string, command: string, platform: NodeJS.Platform, pathExtensions: readonly string[], probe: HarnessProbe): { file: string; extension: string } | null {
  const paths = platform === 'win32' ? path.win32 : path.posix
  for (const extension of pathExtensions) {
    const file = paths.join(dir, `${command}${extension}`)
    if (probe.isExecutableFile(file)) return { file, extension }
  }
  return null
}

/** Windows 按名字启动进程时只会补 `.exe`；`.cmd` / `.bat` 包装脚本必须给出完整路径。 */
function needsExplicitArgument(platform: NodeJS.Platform, extension: string): boolean {
  return platform === 'win32' && extension !== '.exe'
}

/**
 * 制定引擎 CLI 的启动方案：哪些已在 PATH 上、哪些要补目录、哪些要显式传路径、哪些确实没有。
 * 某个引擎缺失只记一条提醒，不影响其他引擎。
 */
export function planHarnessLaunch(options: PlanHarnessOptions): HarnessLaunchPlan {
  const platform = options.platform ?? process.platform
  const env = options.env
  const probe = options.probe ?? fileSystemProbe
  const home = absolute(options.home ?? os.homedir(), platform)

  /* 不采用 PATHEXT：其中列出的 .js / .vbs 等不该被当成引擎命令。
     只认可执行文件与 npm 生成的包装脚本，可执行文件优先。 */
  const pathExtensions = platform === 'win32' ? WINDOWS_PATH_EXTENSIONS : ['']
  const executableExtensions = platform === 'win32' ? ['.exe'] : ['']
  const searchPath = pathDirectories(env, platform)
  const springJson = harnessConfigFromSpringJson(env.SPRING_APPLICATION_JSON)

  const args: string[] = []
  const found: Partial<Record<HarnessId, string>> = {}
  const configured: HarnessId[] = []
  const missing: HarnessId[] = []
  const notes: string[] = []
  const warnings: string[] = []
  const skippedDirectories = new Map<string, string>()

  /* Windows 比较路径不区分大小写。 */
  const pathKey = (dir: string) => (platform === 'win32' ? dir.toLowerCase() : dir)
  const knownPathKeys = new Set(searchPath.map(pathKey))
  /* 待补目录按候选优先级排名，最后统一排序：多个目录都带有 node 等命令时，
     排在前面的候选目录先被解析，结果不随引擎的探测顺序变化。 */
  const rankedEntries = new Map<string, { dir: string; rank: number }>()
  const addPathEntry = (dir: string, rank: number): void => {
    const key = pathKey(dir)
    if (knownPathKeys.has(key) || rankedEntries.has(key)) return
    knownPathKeys.add(key)
    rankedEntries.set(key, { dir, rank })
  }

  const candidateDirs = candidateDirectories(env, home, platform, probe)
  const nodeDirs = nodeDirectories(env, home, platform, probe)
  const candidateRank = (dir: string) => candidateDirs.indexOf(dir)
  const nodeRank = (dir: string) => candidateDirs.length + nodeDirs.indexOf(dir)

  for (const spec of HARNESS_CLIS) {
    const explicit = explicitBin(env, spec, springJson)
    if (explicit !== undefined) {
      configured.push(spec.id)
      notes.push(`[harness] ${spec.command}：使用显式配置，不做自动发现`)
      continue
    }
    let resolved: { file: string; extension: string } | null = null
    for (const dir of searchPath) {
      resolved = executableIn(dir, spec.command, platform, pathExtensions, probe)
      if (resolved) break
    }
    if (resolved) {
      found[spec.id] = resolved.file
      notes.push(`[harness] ${spec.command}：已在 PATH 上（${resolved.file}）`)
    } else {
      for (const dir of candidateDirs) {
        const hit = executableIn(dir, spec.command, platform, pathExtensions, probe)
        if (!hit) continue
        const inspection = probe.inspectDirectory(dir)
        if (inspection === null || !inspection.trusted) {
          const reason = inspection?.reason ?? '目录不存在'
          skippedDirectories.set(dir, reason)
          continue
        }
        resolved = hit
        found[spec.id] = hit.file
        addPathEntry(dir, candidateRank(dir))
        notes.push(`[harness] ${spec.command}：桌面 PATH 未包含，已补充目录 ${dir}`)
        break
      }
    }
    if (!resolved) {
      missing.push(spec.id)
      warnings.push(`[harness] 未找到 ${spec.command}，该引擎将显示为未安装；可设置 ${spec.envNames[1]} 指定可执行文件`)
      continue
    }
    if (needsExplicitArgument(platform, resolved.extension)) {
      args.push(`--fengmotion.harness.${spec.property}=${resolved.file}`)
    }
  }

  /* Node 依赖：只在 PATH 上没有 node 时才找，找到就把所在目录追加到末尾。 */
  let node: string | null = null
  const nodeCommand = 'node'
  for (const dir of searchPath) {
    const hit = executableIn(dir, nodeCommand, platform, executableExtensions, probe)
    if (hit) {
      node = hit.file
      break
    }
  }
  if (node === null) {
    for (const dir of nodeDirs) {
      const hit = executableIn(dir, nodeCommand, platform, executableExtensions, probe)
      if (!hit) continue
      const inspection = probe.inspectDirectory(dir)
      if (inspection === null || !inspection.trusted) {
        skippedDirectories.set(dir, inspection?.reason ?? '目录不存在')
        continue
      }
      node = hit.file
      addPathEntry(dir, nodeRank(dir))
      notes.push(`[harness] PATH 上没有 node，已补充目录 ${dir}（引擎 CLI 多为 Node 脚本）`)
      break
    }
  }
  if (node === null && Object.keys(found).length > 0) {
    warnings.push('[harness] 未找到 node；以 Node 脚本形式安装的引擎 CLI 可能无法启动')
  }
  for (const [dir, reason] of skippedDirectories) {
    warnings.push(`[harness] 跳过不可信的目录 ${dir}：${reason}（可设置显式配置指定可执行文件）`)
  }

  const pathEntries = [...rankedEntries.values()]
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.dir)

  return { args, pathEntries, found, configured, missing, node, notes, warnings }
}

/**
 * 把目录追加到 PATH 末尾，返回新的环境变量对象；不修改传入的对象。
 * 没有需要追加的目录时，PATH 保持原样（连原始字符串都不动）。
 */
export function applyPathEntries(env: NodeJS.ProcessEnv, entries: readonly string[], platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  if (entries.length === 0) return { ...env }
  const delimiter = (platform === 'win32' ? path.win32 : path.posix).delimiter
  const existing = (env.PATH ?? '').replace(/[:;]+$/, '')
  const joined = entries.join(delimiter)
  return { ...env, PATH: existing === '' ? joined : `${existing}${delimiter}${joined}` }
}
