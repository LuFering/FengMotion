/** 尾部保留的字符数：够放下「_v2.mp4」「-final.png」这类区分近似文件的后缀 */
const TAIL = 10

/**
 * 文件名中间省略：前段可截断，尾段（版本号 + 扩展名）始终可见。
 * 「片头_v1.mp4」「片头_v2.mp4」尾部省略后会显示成同一个「片头_…」，用户分不出来。
 * 完整名称由外层 title / aria-label 提供。
 */
export function AssetName({ name }: { name: string }) {
  if (name.length <= TAIL + 4) return <>{name}</>
  return (
    <span className="mya-name-split">
      <span className="mya-name-head">{name.slice(0, -TAIL)}</span>
      <span className="mya-name-tail">{name.slice(-TAIL)}</span>
    </span>
  )
}
