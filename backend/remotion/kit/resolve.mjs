/**
 * FengMotion 动效组件包（kit）的解析约定：最终渲染、截帧自检、实时预览三处打包共用。
 *
 * <p>项目源码用固定导入名 {@link KIT_IMPORT} 引用组件；kit 源码在渲染运行时里，
 * 不在项目目录内，所以不算进项目源码指纹。</p>
 *
 * <p><strong>版本</strong>：每个版本是一个不可变目录（kit/v1、kit/v2…），发布后不再修改，
 * 只新增版本。项目在 film.config.json 写 {@code "kit": "v1"} 锁定版本；没写时按
 * {@link DEFAULT_KIT_VERSION}（v1）解析 —— 新版本出现后旧项目照旧用 v1，重渲染不会悄悄变样。
 * 决策记录见 docs/decisions/2026-11-26-motion-kit.md。</p>
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** 项目里使用的导入名。 */
export const KIT_IMPORT = '@fengmotion/kit'

/** 已发布的版本；只增不改。 */
export const KIT_VERSIONS = ['v1', 'v2']

/** 未声明版本时使用的版本：固定为 v1，不跟随最新版。 */
export const DEFAULT_KIT_VERSION = 'v1'

/** 新项目（起步骨架）写入的版本。 */
export const LATEST_KIT_VERSION = KIT_VERSIONS[KIT_VERSIONS.length - 1]

const here = path.dirname(fileURLToPath(import.meta.url))

/** kit 根目录（含各版本子目录）。 */
export function kitRoot() {
  return here
}

/**
 * 校验并规范化版本号。
 *
 * @param version film.config.json 里的 kit 字段；undefined/null 表示未声明
 * @returns 版本号
 */
export function normalizeKitVersion(version) {
  if (version === undefined || version === null) return DEFAULT_KIT_VERSION
  if (typeof version !== 'string' || !KIT_VERSIONS.includes(version)) {
    throw new Error(`kit_version_unknown: film.config.json 的 kit 只能是 ${KIT_VERSIONS.join(' / ')}（收到 ${JSON.stringify(version)}）`)
  }
  return version
}

/** 从项目目录的 film.config.json 读 kit 版本；文件缺失或读不出时按默认版本。 */
export function projectKitVersion(projectDir) {
  let config
  try {
    config = JSON.parse(readFileSync(path.join(projectDir, 'film.config.json'), 'utf8'))
  } catch {
    return DEFAULT_KIT_VERSION
  }
  return normalizeKitVersion(config?.kit)
}

/** 某个版本的入口文件（绝对路径）。 */
export function kitEntry(version = DEFAULT_KIT_VERSION) {
  const entry = path.join(here, normalizeKitVersion(version), 'index.ts')
  if (!existsSync(entry)) throw new Error(`kit_missing: 渲染运行时缺少动效组件包 ${version}`)
  return entry
}

/** 某个版本目录。 */
export function kitDir(version = DEFAULT_KIT_VERSION) {
  return path.dirname(kitEntry(version))
}

function walk(dir, rel = '') {
  const out = []
  const entries = readdirSync(path.join(dir, rel), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of entries) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...walk(dir, childRel))
    /* 字体等打包资源也进哈希：v2 起 kit 自带字体文件，换字体同样要让缓存失效、被不可变测试发现。
       v1 目录里只有 ts/tsx，加上这些扩展名不改变 v1 的哈希。 */
    else if (entry.isFile() && /\.(ts|tsx|woff2|woff|ttf|otf)$/.test(entry.name)) out.push(childRel)
  }
  return out
}

/**
 * 某个版本全部源码的内容哈希：进打包缓存键，也给测试锁定「已发布版本不再改」。
 *
 * @returns 64 位十六进制 sha256
 */
export function kitHash(version = DEFAULT_KIT_VERSION) {
  const dir = kitDir(version)
  const hash = createHash('sha256')
  for (const rel of walk(dir)) {
    const file = path.join(dir, rel)
    hash.update(`file ${rel} ${statSync(file).size}\n`)
    hash.update(readFileSync(file))
  }
  return hash.digest('hex')
}

/** 写进渲染结果 dependencies 的标识，如 "v1+3f2a9c1d"。 */
export function kitProvenance(version = DEFAULT_KIT_VERSION) {
  const v = normalizeKitVersion(version)
  return `${v}+${kitHash(v).slice(0, 8)}`
}
