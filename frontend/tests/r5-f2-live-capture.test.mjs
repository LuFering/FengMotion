import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('live preview capture protocol is additive (old commands untouched)', () => {
  const proto = read('src/features/workbench/model/livePreviewProtocol.ts')
  assert.match(proto, /type: 'capture'; requestId: string; frame\?: number/)
  assert.match(proto, /type: 'capture-result'; requestId: string; ok: true; image: string; width: number; height: number; frame: number/)
  for (const old of ["type: 'play'", "type: 'seek'; frame: number", "type: 'select-src'", "type: 'region'; rect: LiveRect"]) assert.ok(proto.includes(old), old)
})

test('harness answers capture after seeking and pausing; unknown commands still ignored', () => {
  const entry = read('live-preview/harness/LivePreview.tsx')
  const at = entry.indexOf("cmd.type === 'capture'")
  assert.ok(at > 0)
  const block = entry.slice(at, at + 700)
  assert.match(block, /player\.pause\(\)/)
  assert.match(block, /player\.seekTo\(/)
  assert.match(block, /captureCanvas\(resolved\.width, resolved\.height\)/)
  assert.match(block, /type: 'capture-result'/)
  const capture = read('live-preview/harness/capture.ts')
  assert.match(capture, /foreignObject/)
  assert.match(capture, /toDataURL\('image\/jpeg', 0\.85\)/)
})

test('workbench side times out when an old harness never answers', () => {
  const hook = read('src/features/workbench/hooks/stage/useLivePreview.ts')
  assert.match(hook, /capture: \(atFrame\?: number\) => new Promise<LiveCaptureResult>/)
  assert.match(hook, /setTimeout\([\s\S]{0,200}旧版本[\s\S]{0,80}4000\)/)
  assert.match(hook, /case 'capture-result'/)
})

test('both film and live reference the playhead frame and attach image + structured fields', () => {
  const cap = read('src/features/workbench/hooks/stage/useFrameCapture.ts')
  assert.match(cap, /live\.capture\(live\.frame\)/)
  assert.match(cap, /media\.currentTime/)
  assert.match(cap, /capturedPreviewRef\.current = \{ id, image: c\.image, capture: c\b/)
  assert.match(cap, /previewImage: c\.image/)
  assert.match(cap, /capture: meta/)
  const wb = read('src/features/workbench/Workbench.tsx')
  assert.match(wb, /await frameCapture\.referenceRegion\(target\.rect/)
  assert.doesNotMatch(wb, /liveRegionHandled/)
  assert.match(read('src/features/workbench/components/stage/live-edit/LiveEditBar.tsx'), /<AnnotationBar/)
  assert.match(read('src/features/workbench/components/stage/ElementInspectorPopover.tsx'), /<AnnotationBar/)
  assert.match(wb, /setComparisonAt\(\{ timeSeconds: liveFrameReady \? live\.time : previewTime \}\)/)
})

test('pure live draft (viewedPreview=null) stays eligible for capture, capability, and submit', () => {
  const cap = read('src/features/workbench/hooks/stage/useFrameCapture.ts')
  assert.match(cap, /if \(!viewedPreview && !live\) return null/)
  assert.match(cap, /if \(!viewedPreview && c\.source !== 'live'\) return/)
  assert.match(cap, /liveVisualId\(args\.projectId\)/)
  const manifest = read('src/features/workbench/hooks/modify-target/useTimelineManifest.ts')
  assert.equal((manifest.match(/hasPreview: Boolean\(viewedPreview \|\| liveTimeline\)/g) ?? []).length, 2)
  const realModify = read('src/features/workbench/hooks/submit/useRealModify.ts')
  assert.match(realModify, /scopeHint\?\.annotationBase\?\.live/)
})
