import { createHash } from 'node:crypto'
import { createReadStream, constants } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm } from 'node:fs/promises'
import path from 'node:path'

async function exists(file: string) {
  try { await lstat(file); return true }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e }
}

export async function libraryDestination(source: string, selected: string) {
  const parent = await realpath(selected)
  const dest = path.join(parent, 'FengMotion-library')
  const root = await exists(source) ? await realpath(source) : path.resolve(source)
  const relative = path.relative(root, dest)
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
      || await exists(dest)) throw new Error('请选择素材库以外、没有同名子目录的位置')
  return dest
}

async function digest(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function copyTree(from: string, to: string, top = true) {
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (top && entry.name === '.uploads') continue // 未提交的临时上传没有跨启动会话
    const file = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isDirectory()) {
      await mkdir(target)
      await copyTree(file, target, false)
    } else if (entry.isFile()) {
      await copyFile(file, target, constants.COPYFILE_EXCL)
      if (await digest(file) !== await digest(target)) throw new Error('素材副本校验失败')
    } else throw new Error('素材库包含链接或特殊文件')
  }
}

// 仅在持有单实例锁、随包后端尚未启动时运行。持久化新根目录之前不碰旧库。
export async function copyLibrary(source: string, target: string) {
  const parent = path.dirname(target)
  if (await libraryDestination(source, parent) !== target || !(await lstat(source)).isDirectory()) {
    throw new Error('素材库路径无效')
  }
  const staging = await mkdtemp(path.join(parent, '.fm-library-'))
  try {
    await copyTree(source, staging)
    if (await exists(target)) throw new Error('目标目录已存在')
    await rename(staging, target)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
