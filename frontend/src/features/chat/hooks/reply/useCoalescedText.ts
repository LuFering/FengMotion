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
 * <p>定时器由每次 effect 自己安排、自己在清理里撤掉，不靠跨 effect 的 ref 守卫：
 * 开发模式 StrictMode 会把 effect 卸载再重挂，旧写法清理时只 clearTimeout、没把守卫复位，
 * 重挂后守卫永远成立、再也不排定时器，界面停在第一段直到 completed 才跳全文。</p>
 *
 * <p>为什么依赖是 [pending, shown] 而不含 text：持续输出时 text 每个 token 都变，
 * 若随 text 重排定时器就成了防抖（一直输出就一直不刷新）。只在「已交出一拍」（shown 变）
 * 或「有无待交文字」翻转时重排，窗口内后到的增量由 latestRef 带进同一拍。</p>
 *
 * @param live 是否仍在流式中；否则原样返回
 */
export function useCoalescedText(text: string, live: boolean): string {
  const [shown, setShown] = useState(text)
  const latestRef = useRef(text)
  const pending = live && text !== shown

  /* 先于下面的定时 effect 执行：到点时读到的一定是本次渲染的最新文字 */
  useEffect(() => {
    latestRef.current = text
  }, [text])

  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setShown(latestRef.current), COALESCE_MS)
    return () => clearTimeout(timer)
  }, [pending, shown])

  return live && text.startsWith(shown) ? shown : text
}
