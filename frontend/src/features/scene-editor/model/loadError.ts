/** 场景编辑器分包加载失败的原因：浏览器给的是英文 TypeError，换成用户能判断的话，原文附在后面。 */
export function editorLoadReason(error: Error): string {
  /* 原文里的模块地址只留文件名：桌面版走 file:// 加载时，完整地址会把本机绝对路径显示在界面上 */
  const raw = (error.message || String(error)).replace(/(?:file|https?):\/\/\S*?([^/\s?#]+)(?:[?#]\S*)?(?=\s|$)/g, '$1')
  if (/dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to fetch/i.test(raw))
    return `编辑器文件没有下载下来（可能是本机服务刚更新或网络中断）。原始信息：${raw}`
  return raw
}
