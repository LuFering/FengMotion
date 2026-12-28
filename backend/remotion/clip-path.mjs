// 工作台和渲染清单共用。此模块也打包进浏览器，不能依赖 Node 内置模块。
export const CLIP_NAME_MAX_LEN = 80
const separator = ' · '

export function cleanTrackText(value, limit, fallback) {
  const text = String(value ?? '').replace(/\p{Cc}+/gu, ' ').trim() || fallback
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
}

// 短名称完整保留，长名称平分剩余空间。
function fit(parts) {
  let budget = CLIP_NAME_MAX_LEN - separator.length * (parts.length - 1)
  const order = parts.map((_, i) => i).sort((a, b) => parts[a].length - parts[b].length || b - a)
  const result = []
  for (const [index, i] of order.entries()) {
    result[i] = cleanTrackText(parts[i], Math.floor(budget / (parts.length - index)), '')
    budget -= result[i].length
  }
  return result.join(separator)
}

/** ancestors 从最外层到直接父级。只对同层、同名且同时出现的场景片段补充路径。 */
export function qualifiedName(clip, clips) {
  const {name, ancestors, group, start, duration} = clip
  if (!ancestors.length || !group.startsWith('场景层 ')) return name
  const keys = new Set()
  for (const other of clips) {
    if (other === clip || other.group !== group || other.name !== name ||
        other.start >= start + duration - 1e-6 || start >= other.start + other.duration - 1e-6) continue
    for (let i = ancestors.length - 1; i >= 0; i--) {
      if (ancestors[i] !== other.ancestors.at(i - ancestors.length)) {
        keys.add(i)
        break
      }
    }
  }
  if (!keys.size) return name
  const indices = [...keys].sort((a, b) => a - b)
  const path = [...ancestors.slice(indices[0]), name].join(separator)
  if (path.length <= CLIP_NAME_MAX_LEN) return path
  // 超长路径省去共同的中间层。极深路径无法完整表达时仍由引用校验拦截歧义。
  const distinguishing = indices.length > 10 ? [ancestors[indices[0]]] : indices.map(i => ancestors[i])
  return fit([...distinguishing, name])
}
