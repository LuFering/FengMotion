/**
 * Remotion 4.0.519 registers a duration capped by the parent's local duration,
 * even when trimBefore shifts the child's clock. Capture the authored value
 * alongside it. Never change the rendering gate, context or installed files.
 * Used as a bundler loader and by the preview's esbuild plugin.
 */
export default function captureSequenceWindow(source) {
  const start = source.indexOf('var RegularSequenceRefForwardingFunction =')
  const end = source.indexOf('const endThreshold = Math.ceil(cumulatedFrom + from + durationInFrames - 1)', start)
  const registration = 'duration: actualDurationInFrames,'
  const body = source.slice(start, end)
  if (start < 0 || end < 0 || body.split(registration).length !== 4 ||
      !body.includes('const parentSequence =') || !body.includes('registerSequence({')) {
    console.warn('当前 Remotion 版本未匹配序列登记结构，轨道将使用运行时登记时长')
    return source
  }
  // Root rows already use the composition's bounds. Nested Infinity means
  // "until parent ends" and is represented by null across the JSON boundary.
  const extra = ' fmDeclaredDuration: !parentSequence ? actualDurationInFrames : Number.isFinite(durationInFrames) ? durationInFrames : null,'
  return source.slice(0, start) + body.replaceAll(registration, registration + extra) + source.slice(end)
}
