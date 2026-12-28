/**
 * 对话区「跟随最新内容」的判定（纯函数，便于直接测）。
 *
 * <p>以前靠「用户输入后 800ms 内的滚动才算翻走」：拖着滚动条停一下再拖、触控板惯性滚动都会超时，
 * 跟随关不掉，新内容一到又把人拉回底部。现在只看方向：程序自己的滚动只会往底部去，
 * 往上走了、又不在底部，就是用户在翻。</p>
 */

/** 离底部这么近（px）算「贴底」 */
export const FOLLOW_THRESHOLD = 25

export interface ScrollSample {
  /** scrollTop */
  top: number
  /** scrollHeight */
  height: number
  /** clientHeight */
  client: number
}

/**
 * 这次滚动之后是否继续跟随。
 *
 * @param follow  滚动前是否在跟随
 * @param lastTop 上一次滚动事件时的 scrollTop
 */
export function nextFollow(follow: boolean, lastTop: number, s: ScrollSample): boolean {
  const distance = s.height - s.top - s.client
  /* 回到底部附近就恢复跟随（包括内容变短、位置被浏览器夹到底部） */
  if (distance <= FOLLOW_THRESHOLD) return true
  if (!follow) return false
  /* 往上走了 1px 以上：用户在翻，不再抢他的位置 */
  return s.top >= lastTop - 1
}
