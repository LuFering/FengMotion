/**
 * 全站快捷键单一来源 —— 设置页「快捷键」分区与全局 `?` 速查浮层共用同一份数据，
 * 避免两处各记一份、改一处漏一处。
 */
export const APP_SHORTCUTS: Array<{ area: string; name: string; keys: string[] }> = [
  { area: '工作台 · 时间线聚焦时', name: '逐帧查看', keys: ['←', '→'] },
  { area: '工作台 · 时间线聚焦时', name: '设置选区起点 / 终点', keys: ['I', 'O'] },
  { area: '工作台 · 时间线聚焦时', name: '上一个 / 下一个切点', keys: ['[', ']'] },
  { area: '参考片库', name: '播放 / 暂停当前片段', keys: ['Space'] },
  { area: '参考片库', name: '上一个 / 下一个片段', keys: ['←', '→'] },
  { area: '我的素材', name: '在卡片间移动焦点', keys: ['←', '↑', '→', '↓'] },
  { area: '我的素材', name: '打开当前卡片的详情', keys: ['Enter'] },
  { area: '全局', name: '打开快速搜索', keys: ['Ctrl', 'K'] },
  { area: '全局', name: '展开 / 收起导航栏', keys: ['Ctrl', 'B'] },
  { area: '全局', name: '打开设置', keys: ['Ctrl', ','] },
  { area: '全局', name: '快捷键速查', keys: ['?'] },
  { area: '全局', name: '关闭覆层 / 弹窗 / 选择模式', keys: ['Esc'] },
]
