/**
 * 监看器提示（notice）显示在哪一处。
 *
 * <p>同一条 notice 以前同时出现在画面右上浮条（MonitorVisual）和监看器底部状态条
 * （WorkbenchMonitor），等于把一句话说两遍。规则：</p>
 * <ul>
 *   <li>有画面（MonitorVisual 走「这次制作做出来的画面」分支，即 viewedPreview 且非实时画面）
 *       → 只用画面右上浮条；</li>
 *   <li>其它情况（实时画面、素材预览、空态引导）→ 画面里没有浮条，只用底部状态条。</li>
 * </ul>
 * <p>两处必须用同一个判定，否则会出现「两处都显示」或「两处都不显示」。</p>
 *
 * @param hasViewedPreview 是否在看本次制作的画面
 * @param hasLive 是否是实时画面
 */
export function monitorNoticePlacement(hasViewedPreview: boolean, hasLive: boolean): 'inline' | 'bar' {
  return hasViewedPreview && !hasLive ? 'inline' : 'bar'
}
