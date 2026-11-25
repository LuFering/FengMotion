import { useEffect, useRef, useState } from 'react'

/** 合并窗口：这段时间内到达的增量合成一次渲染 */
const COALESCE_MS = 50

/**
 * 流式文字按固定间隔合并后再渲染：后端逐 token 推送，每来一个就重渲染整条回复既费又碎。
 * 窗口内第一次变化起计时，到点把最新文字一次交出去（节流，不是防抖：持续输出时也按拍更新）。
 *
 * <p>不额外控节奏：收到多少就显示多少，顺滑感来自分块淡入（见 MarkdownText）。
 * 文字被替换得比已显示的短、或流式结束时，立即返回最新文字，不显示过期内容。</p>
 *
 * @param live 是否仍在流式中；否则原样返回
 */
export function useCoalescedText(text: string, live: boolean): string {
  const [shown, setShown] = useState(text)
  const latestRef = useRef(text)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    latestRef.current = text
    if (!live) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      return
    }
    if (timerRef.current !== null) return
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setShown(latestRef.current)
    }, COALESCE_MS)
  }, [text, live])

  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
  }, [])

  return live && text.startsWith(shown) ? shown : text
}
