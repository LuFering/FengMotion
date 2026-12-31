import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { lstat, readdir, readFile, rm, unlink } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

export const executables = ['chrome', 'ffmpeg', 'dsh', 'codex', 'claude', 'opencode'] as const
export type Executable = typeof executables[number]
export type Credential = 'dashscope' | 'github'
export type DesktopPreferences = {
  taskNotifications: boolean
  tray: boolean
  reveal: boolean
  updates: boolean
  autoAsr: boolean
  transcribeImports: boolean
  encoding: 'auto' | 'software'
  pace: 'sketch' | 'direct'
  proxyMode: 'system' | 'direct' | 'custom'
  proxy: string
  library: string
  pendingLibrary: string
  dshHome: string
  concurrency: number
  timeout: number
  workspace: string
  codexHome: string
  exports: string
  binaries: Partial<Record<Executable, string>>
  encrypted: Partial<Record<Credential, string>>
}

const directory = (v: unknown) => typeof v === 'string' && path.isAbsolute(v) && !v.includes('\0') ? path.normalize(v) : ''
const choice = (v: unknown, options: number[], fallback: number) => typeof v === 'number' && options.includes(v) ? v : fallback

export function normalizePreferences(raw: Partial<DesktopPreferences>, env = process.env): DesktopPreferences {
  const seconds = Number(env.FENGMOTION_AGENT_TIMEOUT)
  const timeout = Number.isInteger(seconds) && seconds > 0 && seconds <= 2147483647 ? seconds : 0
  const binaries: DesktopPreferences['binaries'] = {}
  for (const key of executables) {
    const file = directory(raw.binaries?.[key])
    if (file) binaries[key] = file
  }
  const encrypted: DesktopPreferences['encrypted'] = {}
  for (const key of ['github', 'dashscope'] as const) {
    const cipher = raw.encrypted?.[key]
    if (typeof cipher === 'string' && cipher) encrypted[key] = cipher
  }
  return {
    library: directory(raw.library), pendingLibrary: directory(raw.pendingLibrary), dshHome: directory(raw.dshHome),
    transcribeImports: raw.transcribeImports === true,
    pace: raw.pace === 'sketch' ? 'sketch' : 'direct',
    encoding: raw.encoding === 'software' ? 'software' : 'auto',
    proxyMode: raw.proxyMode === 'direct' || raw.proxyMode === 'custom' ? raw.proxyMode : 'system',
    proxy: typeof raw.proxy === 'string' && !raw.proxy.includes('@') ? raw.proxy : '',
    taskNotifications: raw.taskNotifications !== false,
    tray: raw.tray === true, reveal: raw.reveal === true, updates: raw.updates !== false,
    autoAsr: typeof raw.autoAsr === 'boolean' ? raw.autoAsr : !/^(false|off|no|0)$/i.test(env.FENGMOTION_ASR_AUTO_DOWNLOAD ?? ''),
    // 0 仅表示桌面偏好的「自动」。保留旧版保存的单页上限和显式环境配置。
    concurrency: raw.concurrency === undefined
      ? choice(Number(env.FENGMOTION_RENDER_CONCURRENCY), [1, 2, 3, 4], 0)
      : choice(raw.concurrency, [0, 1, 2, 3, 4], 1),
    timeout: choice(raw.timeout, [0, 600, 1800], timeout),
    workspace: directory(raw.workspace) || directory(env.FENGMOTION_WORKSPACE_ROOT) || directory(env.FENGMOTION_WORKSPACEROOT) || path.join(os.homedir(), 'FengMotion', 'projects'),
    codexHome: directory(raw.codexHome), exports: directory(raw.exports), binaries, encrypted,
  }
}

export function loadPreferences(file: string): DesktopPreferences {
  if (!existsSync(file)) return normalizePreferences({})
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('偏好文件损坏')
  return normalizePreferences(data)
}

export function persistPreferences(file: string, value: DesktopPreferences) {
  const next = normalizePreferences(value)
  const temp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
  try { renameSync(temp, file) } catch (error) {
    unlinkSync(temp)
    throw error
  }
  return next
}

export function backendSettings(prefs: DesktopPreferences) {
  const args = [`--fengmotion.workspace-root=${prefs.workspace}`]
  args.push(`--fengmotion.asr.transcribe-imports=${prefs.transcribeImports}`, `--fengmotion.creation.pace=${prefs.pace}`)
  if (prefs.library) args.push(`--fengmotion.asset.library-root=${prefs.library}`)
  if (prefs.dshHome) {
    const patch = path.join(prefs.dshHome, 'profiles', 'desktop', 'cordis.patch.yml')
    args.push(`--fengmotion.harness.patch=${existsSync(patch) ? patch : ''}`)
  }
  if (prefs.codexHome) args.push(`--fengmotion.harness.codex-home=${prefs.codexHome}`)
  const properties = {
    chrome: 'remotion.browser', ffmpeg: 'asset.ffmpeg', dsh: 'harness.bin',
    claude: 'harness.claude-bin', codex: 'harness.codex-bin', opencode: 'harness.opencode-bin',
  }
  for (const key of executables) {
    if (prefs.binaries[key]) args.push(`--fengmotion.${properties[key]}=${prefs.binaries[key]}`)
  }
  return {
    args,
    env: {
      ...(prefs.dshHome ? { DSH_HOME: prefs.dshHome } : {}),
      FENGMOTION_HARDWARE_ENCODING: prefs.encoding,
      FENGMOTION_AGENT_TIMEOUT: String(prefs.timeout),
      FENGMOTION_RENDER_CONCURRENCY: prefs.concurrency ? String(prefs.concurrency) : '',
      FENGMOTION_ASR_AUTO_DOWNLOAD: String(prefs.autoAsr),
    },
  }
}

export function storageRoots(data: string, workspace: string) {
  const home = os.homedir()
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Caches') : process.env.XDG_CACHE_HOME || path.join(home, '.cache')
  return {
    workspace,
    library: directory(process.env.FENGMOTION_ASSET_LIBRARYROOT || process.env.FENGMOTION_ASSET_LIBRARY_ROOT) || path.join(data, 'library'),
    asr: directory(process.env.FENGMOTION_ASR_MODELS_DIR) || path.join(data, 'models', 'asr'),
    previews: path.join(data, 'fx-previews'),
    bundles: directory(process.env.FENGMOTION_BUNDLE_CACHE) || path.join(base, 'fengmotion', 'remotion-bundle'),
  }
}

async function stat(file: string) {
  try { return await lstat(file) } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

async function list(root: string) {
  return (await stat(root))?.isDirectory() ? readdir(root, { withFileTypes: true }) : []
}

async function bytes(file: string): Promise<number> {
  const info = await stat(file)
  if (info?.isFile()) return info.size
  let size = 0
  if (info?.isDirectory()) {
    for (const item of await list(file)) size += await bytes(path.join(file, item.name))
  }
  return size
}

export async function modelReady(root: string) {
  const model = path.join(root, 'sherpa-onnx-fire-red-asr2-ctc-zh_en-int8-2026-02-25')
  const files = [path.join(model, 'model.int8.onnx'), path.join(model, 'tokens.txt'), path.join(root, 'silero_vad_v5.onnx')]
  for (const file of files) {
    const info = await stat(file)
    if (!info?.isFile() || !info.size) return false
  }
  return true
}

// 只清理有完整标记的旧打包副本和可再生预览。排除源码、renders、未完成目录和符号链接。
export async function inspectStorage(roots: ReturnType<typeof storageRoots>, clear = false) {
  let projects = 0, cache = 0, removed = 0
  const old = Date.now() - 24 * 3600_000
  for (const item of await list(roots.workspace)) {
    if (!item.isDirectory()) continue
    const root = path.join(roots.workspace, item.name)
    const marker = path.join(root, 'project.json')
    const info = await stat(marker)
    if (!info?.isFile() || info.size > 65536) continue
    let identity
    try { identity = JSON.parse(await readFile(marker, 'utf8')) } catch { continue }
    if (typeof identity?.id !== 'string' || !/^[\w-]{1,200}$/.test(identity.id)) continue
    projects += await bytes(root)
    const control = path.join(root, '.fengmotion')
    if (!(await stat(control))?.isDirectory()) continue
    const posters = path.join(control, 'posters')
    for (const entry of await list(posters)) {
      if (!entry.isFile() || !/^v\d+-[a-f0-9]{64}\.webp$/.test(entry.name)) continue
      const file = path.join(posters, entry.name)
      const poster = await stat(file)
      if (!poster?.isFile()) continue
      projects -= poster.size
      if (clear) { await unlink(file); removed += poster.size }
      else cache += poster.size
    }
  }
  for (const item of await list(roots.previews)) {
    if (!item.isFile() || !/^[a-f0-9]{20}-[a-f0-9]{12}\.mp4$/.test(item.name)) continue
    const file = path.join(roots.previews, item.name)
    const size = await bytes(file)
    if (clear) { await unlink(file); removed += size }
    else cache += size
  }
  for (const item of await list(roots.bundles)) {
    if (!item.isDirectory() || !/^[a-f0-9]{32}$/.test(item.name)) continue
    const dir = path.join(roots.bundles, item.name)
    const mark = path.join(dir, '.fengmotion-bundle-complete')
    const info = await stat(mark)
    if (!info?.isFile() || info.size > 64 || (await readFile(mark, 'utf8')).trim() !== item.name) continue
    const size = await bytes(dir)
    if (clear && info.mtimeMs < old && (await stat(mark))?.mtimeMs === info.mtimeMs) {
      await rm(dir, { recursive: true })
      removed += size
    } else cache += size
  }
  return { projects: Math.max(0, projects), cache, removed, models: await bytes(roots.asr) }
}

/** 锁屏只展示固定文案，不接收项目标题、用户输入或错误原文。 */
export function taskNotice(enabled: boolean, focused: boolean, minimized: boolean, projectId: unknown, event: unknown) {
  if (!enabled || (focused && !minimized) || typeof projectId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(projectId)) return null
  const body = event === 'ready' ? '本轮创作已完成，可以预览了。'
    : event === 'rendered' ? '正式成片已生成，点击查看版本和下载。'
    : event === 'attention' ? '需要补充信息或审批，点击返回项目。'
    : event === 'failed' ? '本轮创作已中断，点击查看原因和恢复方式。' : null
  return body ? { projectId, body } : null
}
