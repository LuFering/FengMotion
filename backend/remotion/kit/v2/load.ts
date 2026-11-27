/**
 * 读工程 public/ 下的 JSON 数据文件（字幕、节拍、静音区间）的公共 hook。
 *
 * 加载期间用 delayRender 挡住截帧，读到并校验通过后才出画；文件不存在或格式不对时 cancelRender 并给出中文原因，
 * 不会静默渲染出没有字幕 / 没有卡点的片子。同一文件同一解析器只请求一次。
 */
import {useEffect, useState} from 'react'
import {cancelRender, continueRender, delayRender, staticFile} from 'remotion'
import {parseBeats, type BeatData} from './beats'
import {normalizeCaptions, normalizeSilences, type Caption, type Silence} from './captions'

const cache = new Map<string, unknown>()

/** public/ 下的相对路径（'captions/a.json'，误写成 'public/captions/a.json' 也行）或完整 URL。 */
export const resolvePublic = (file: string) => (/^(https?:|data:|blob:|\/)/.test(file) ? file : staticFile(file.replace(/^\.?\/?public\//, '')))

/**
 * 读 JSON 并用 parse 校验 / 规整。返回 null 表示还在加载。
 *
 * @param file  public/ 下的相对路径，如 'analysis/song.beats.json'
 * @param parse 校验函数：格式不对时 throw（错误信息会成为渲染失败原因）
 * @param label 中文名称，用在错误信息里，如「字幕」「节拍」
 * @param fallback 可选文件：文件不存在（HTTP 404）时用这个值继续渲染，而不是让渲染失败；格式不对仍然报错
 */
export function usePublicJson<T>(file: string, parse: (data: unknown, file: string) => T, label: string, fallback?: T): T | null {
  const key = `${label}|${file}`
  const [value, setValue] = useState<T | null>(() => (cache.has(key) ? (cache.get(key) as T) : null))
  const [handle] = useState(() => (cache.has(key) ? null : delayRender(`读取${label} ${file}`)))
  useEffect(() => {
    if (handle === null) return
    let alive = true
    fetch(resolvePublic(file))
      .then((res) => {
        if (res.status === 404 && fallback !== undefined) return MISSING
        if (!res.ok) throw new Error(`读取${label}失败（HTTP ${res.status}）：${file}——确认文件在工程 public/ 下，路径写成相对 public/ 的形式`)
        return res.json()
      })
      .then((json) => {
        const parsed = json === MISSING ? (fallback as T) : parse(json, file)
        cache.set(key, parsed)
        if (alive) setValue(parsed)
        continueRender(handle)
      })
      .catch((error) => cancelRender(error instanceof Error ? error : new Error(String(error))))
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, handle, key, label, parse])
  return value
}

const MISSING = Symbol('missing')

/**
 * 读后端逐字字幕 `public/captions/<资产名>.json`（Caption[]，毫秒）。字段名写错、秒当毫秒时渲染失败并给中文原因。
 *
 * @example const captions = useCaptions('captions/talk.json'); if (!captions) return null
 */
export function useCaptions(file: string): Caption[] | null {
  return usePublicJson(file, normalizeCaptions, '字幕')
}

/**
 * 读后端节拍文件 `public/analysis/<资产名>.beats.json`（beat-v1 完整结果：全部真实拍点、重拍、响度段落，毫秒）。
 *
 * @example const beats = useBeatAnalysis('analysis/song.beats.json'); if (!beats) return null
 */
export function useBeatAnalysis(file: string): BeatData | null {
  return usePublicJson(file, parseBeats, '节拍')
}

/**
 * 读声学静音区间 `public/analysis/<资产名>.silences.json`，交给 buildTalkingCut({silences}) 让剪辑以声音为准。
 * 默认可选：文件不存在时返回 []（剪辑退回只按字幕时间判断停顿）；`{required: true}` 时缺文件即渲染失败。
 *
 * @example const silences = useSilences('analysis/talk.silences.json'); if (!silences) return null
 */
export function useSilences(file: string, options: {required?: boolean} = {}): Silence[] | null {
  return usePublicJson(file, normalizeSilences, '静音区间', options.required ? undefined : EMPTY_SILENCES)
}

const EMPTY_SILENCES: Silence[] = []
