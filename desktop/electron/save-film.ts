import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { copyFile, link, rename, rm, stat } from 'node:fs/promises'
import { constants, createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

/** 只接受本次后端的项目视频。路径由主进程偏好或系统对话框决定。 */
export async function saveFilm(base: string, url: string, name: string, folder: string,
  choose: (name: string) => Promise<string | undefined>) {
  const api = new URL(base)
  const file = new URL(url)
  const artifact = file.searchParams.get('path') ?? ''
  const ext = path.extname(name).toLowerCase()
  if (!['http:', 'https:'].includes(api.protocol) || file.origin !== api.origin || file.username || file.password ||
    !file.pathname.startsWith(api.pathname.replace(/\/$/, '') + '/') ||
    !/^\/projects\/[\w-]+\/artifacts\/content$/.test(file.pathname.slice(api.pathname.replace(/\/$/, '').length)) ||
    file.searchParams.size !== 1 || !/^renders\/(?!.*\.\.)[^\\:]+$/i.test(artifact) ||
    !['.mp4','.mov','.webm'].includes(ext) || path.extname(artifact).toLowerCase() !== ext ||
    /[\\/:\x00-\x1f]/.test(name) || path.basename(name) !== name) throw Error('invalid film')
  const selected = folder ? path.join(folder, name) : await choose(name)
  if (!selected) return null
  if (path.extname(selected).toLowerCase() !== ext) throw Error('invalid extension')
  const temp = path.join(path.dirname(selected), '.' + randomUUID() + '.part')
  const response = await fetch(file, { redirect: 'error' })
  if (response.status !== 200 || !response.body || !/^(video\/|application\/octet-stream)/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel()
    throw Error('unavailable')
  }
  try {
    await pipeline(response.body, createWriteStream(temp, { flags: 'wx', mode: 0o600 }))
    const { size } = await stat(temp)
    const expected = response.headers.get('content-length')
    if (!size || expected && size !== Number(expected)) throw Error('incomplete')
    if (!folder) {
      await rename(temp, selected)
      return { file: selected, size }
    }
    // 原子发布，同名或并发导出均不覆盖旧文件。
    for (let i = 0; i < 1000; i++) {
      const target = i ? path.join(folder, path.parse(name).name + ' (' + i + ')' + ext) : selected
      try {
        try {
          await link(temp, target)
        } catch (err) {
          // 外接盘可能不支持硬链接。独占复制仍须保留同名文件。
          if (!['ENOTSUP', 'EPERM', 'ENOSYS', 'EOPNOTSUPP'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
          await copyFile(temp, target, constants.COPYFILE_EXCL)
        }
        return { file: target, size }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
    }
    throw Error('name conflict')
  } finally { await rm(temp, { force: true }).catch(() => {}) }
}
