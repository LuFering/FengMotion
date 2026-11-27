/**
 * 读工程 public/ 下的 JSON 数据文件（字幕、节拍、静音区间）的公共 hook。
 *
 * 加载期间用 delayRender 挡住截帧，读到并校验通过后才出画；文件不存在或格式不对时 cancelRender 并给出中文原因，
 * 不会静默渲染出没有字幕 / 没有卡点的片子。同一文件同一解析器只请求一次。
 */
import {useEffect, useState} from 'react'
import {cancelRender, continueRender, delayRender, staticFile} from 'remotion'

const cache = new Map<string, unknown>()

/** public/ 下的相对路径（'captions/a.json'，误写成 'public/captions/a.json' 也行）或完整 URL。 */
export const resolvePublic = (file: string) => (/^(https?:|data:|blob:|\/)/.test(file) ? file : staticFile(file.replace(/^\.?\/?public\//, '')))

/**
 * 读 JSON 并用 parse 校验 / 规整。返回 null 表示还在加载。
 *
 * @param file  public/ 下的相对路径，如 'analysis/song.beats.json'
 * @param parse 校验函数：格式不对时 throw（错误信息会成为渲染失败原因）
 * @param label 中文名称，用在错误信息里，如「字幕」「节拍」
 */
export function usePublicJson<T>(file: string, parse: (data: unknown, file: string) => T, label: string): T | null {
  const key = `${label}|${file}`
  const [value, setValue] = useState<T | null>(() => (cache.has(key) ? (cache.get(key) as T) : null))
  const [handle] = useState(() => (cache.has(key) ? null : delayRender(`读取${label} ${file}`)))
  useEffect(() => {
    if (handle === null) return
    let alive = true
    fetch(resolvePublic(file))
      .then((res) => {
        if (!res.ok) throw new Error(`读取${label}失败（HTTP ${res.status}）：${file}——确认文件在工程 public/ 下，路径写成相对 public/ 的形式`)
        return res.json()
      })
      .then((json) => {
        const parsed = parse(json, file)
        cache.set(key, parsed)
        if (alive) setValue(parsed)
        continueRender(handle)
      })
      .catch((error) => cancelRender(error instanceof Error ? error : new Error(String(error))))
    return () => { alive = false }
  }, [file, handle, key, label, parse])
  return value
}
