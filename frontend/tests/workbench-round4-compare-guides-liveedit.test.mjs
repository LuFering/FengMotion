import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { startViteForModules, spy } from './support/fake-studio.mjs'

const readSrc = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')

let server
let compareMod
let stageVisualsMod
let previewGeometryMod
let topBarToolsMod
let targetRefsMod
let sourceRenderMod
let livePreviewMod
let annotationItemsMod
let tooltipMod

before(async () => {
  server = await startViteForModules()
  compareMod = await server.ssrLoadModule('/src/features/workbench/components/WorkbenchPreviewCompare.tsx')
  stageVisualsMod = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useStageVisuals.ts')
  previewGeometryMod = await server.ssrLoadModule('/src/features/workbench/model/previewGeometry.ts')
  topBarToolsMod = await server.ssrLoadModule('/src/features/workbench/components/topbar/TopBarTools.tsx')
  targetRefsMod = await server.ssrLoadModule('/src/features/workbench/hooks/modify-target/useTargetReferences.ts')
  sourceRenderMod = await server.ssrLoadModule('/src/api/sourceRender.ts')
  livePreviewMod = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  annotationItemsMod = await server.ssrLoadModule('/src/features/workbench/model/annotationItems.ts')
  tooltipMod = await server.ssrLoadModule('/src/shared/ui/tooltip.tsx')
})

after(async () => {
  await server?.close()
})

/* ------------------------------------------------------------------ */
/* 1. 双版本对比全链加固（WorkbenchPreviewCompare / useStageVisuals）   */
/* ------------------------------------------------------------------ */

function sceneVisual(version, overrides = {}) {
  return {
    id: `scene:${version}`,
    origin: 'scene',
    tier: 'final',
    tierLabel: `场景版本 v${version}`,
    name: `v${version}.mp4`,
    media: 'video',
    file: `/renders/v${version}.mp4`,
    runId: `scene-${version}`,
    artifactId: `scene-${version}`,
    workflowId: '',
    revision: version,
    createdAt: `2026-12-2${version}T10:00:00Z`,
    artifactKind: 'scene-version',
    stale: false,
    ...overrides,
  }
}

test('useStageVisuals.selectComparablePair：查看非最新 scene 视频时优先以 [viewedPreview, newest] 构造对比对', () => {
  const v3 = sceneVisual(3)
  const v2 = sceneVisual(2)
  const v1 = sceneVisual(1)
  const list = [v3, v2, v1]

  assert.deepEqual(stageVisualsMod.selectComparablePair(list, v1), [v1, v3])
  assert.deepEqual(stageVisualsMod.selectComparablePair(list, v3), [v2, v3])
  assert.deepEqual(stageVisualsMod.selectComparablePair(list, null), [v2, v3])
  assert.deepEqual(
    stageVisualsMod.selectComparablePair(list, { ...v1, origin: 'editor', id: 'editor:1' }),
    [v2, v3],
    '非 scene 来源预览不覆盖默认 scene 对比对',
  )
  assert.equal(stageVisualsMod.selectComparablePair([v3], v3), null)
})

test('WorkbenchPreviewCompare：区域框仅在接近 initialTime（±0.35s）时显示，且任一侧为视频即渲染联动播放条', () => {
  const src = readSrc('features/workbench/components/WorkbenchPreviewCompare.tsx')
  const fnMatch = src.match(/function isCompareRegionNearTime\([^)]*\): boolean \{\n((?:  [^\n]*\n)+)\}/)
  assert.ok(fnMatch, '应存在 isCompareRegionNearTime 辅助函数')
  const isNear = new Function(`return (currentTime, initialTime, toleranceSeconds = 0.35) => {\n${fnMatch[1]}}`)()
  assert.equal(isNear(2.0, 2.0), true)
  assert.equal(isNear(2.35, 2.0), true)
  assert.equal(isNear(1.65, 2.0), true)
  assert.equal(isNear(2.36, 2.0), false)
  assert.equal(isNear(0.0, 2.0), false)
  assert.equal(isNear(5.0, undefined), true)

  const leftImage = sceneVisual(1, { media: 'image', file: '/renders/v1.png', name: 'v1.png' })
  const rightVideo = sceneVisual(2, { media: 'video', file: '/renders/v2.mp4', name: 'v2.mp4' })
  const html = renderToStaticMarkup(React.createElement(compareMod.WorkbenchPreviewCompare, {
    left: leftImage,
    right: rightVideo,
    focused: false,
    onClose() {},
    onFocus() {},
    onDiscuss() {},
  }))
  assert.match(html, /aria-label="同步对比时间"/, '左侧为图、右侧为视频时仍应展示联动播放条')

  assert.match(src, /onDiscuss\(visual, seconds, dataUrl, regionToAttach, \{ width, height, capture \}\)/)
  assert.match(src, /if \(index === 0 && duration > 0\)/, 'linked 同步仅由主时钟同步副侧并要求 duration > 0')
  assert.match(src, /other && !other\.seeking && other\.readyState >= 1/)
  assert.match(src, /if \(mode === 'independent'\) \{\s*setSidePlaying\(\(old\) => \[index === 0 \? false : old\[0\], index === 1 \? false : old\[1\]\]\)/)
  assert.match(src, /v\.pause\(\)\s*v\.removeAttribute\('src'\)\s*v\.load\(\)/)
  assert.match(src, /disabled=\{sideFailed\}/)
  assert.match(src, /key=\{`\$\{visual\.id\}:\$\{bbox\.x\}:\$\{bbox\.y\}:\$\{bbox\.w\}:\$\{bbox\.h\}`\}/)
})

/* ------------------------------------------------------------------ */
/* 2. 辅助线实时态 + 换版防冻结 + 保存当前帧加固                        */
/* ------------------------------------------------------------------ */

test('MonitorOverlayGuides.resolveOverlayRect：排除黑边并准确计算实时/成片画面矩形', () => {
  const guidesSrc = readSrc('features/workbench/components/MonitorOverlayGuides.tsx')
  const fnMatch = guidesSrc.match(/function resolveOverlayRect\([\s\S]*?\): MediaRect \| null \{\n((?:  [^\n]*\n)+)\}/)
  assert.ok(fnMatch, '应存在 resolveOverlayRect 辅助函数')
  const resolveOverlayRect = new Function(
    'containedMediaRect',
    `return (contentBox, hostBox, naturalWidth, naturalHeight) => {\n${fnMatch[1]}}`,
  )(previewGeometryMod.containedMediaRect)

  const host = { left: 100, top: 50, width: 800, height: 600 }
  // 16:9 画面装进 800x600 容器：宽 800、高 450，上下各留 75px 黑边
  const rect = resolveOverlayRect(host, host, 1920, 1080)
  assert.deepEqual(rect, {
    left: 0,
    top: 75,
    width: 800,
    height: 450,
    naturalWidth: 1920,
    naturalHeight: 1080,
  })
  // 实时 iframe 居中偏移
  const liveBox = { left: 260, top: 80, width: 480, height: 270 }
  const liveRect = resolveOverlayRect(liveBox, host, 1920, 1080)
  assert.deepEqual(liveRect, {
    left: 160,
    top: 30,
    width: 480,
    height: 270,
    naturalWidth: 1920,
    naturalHeight: 1080,
  })
  assert.equal(resolveOverlayRect(host, host, 0, 1080), null)
  assert.equal(resolveOverlayRect(null, host, 1920, 1080), null)

  const visualSrc = readSrc('features/workbench/components/stage/MonitorVisual.tsx')
  assert.match(visualSrc, /<MonitorOverlayGuides\s+key=\{`guides:\$\{viewedPreview\.id\}`\}/, '成片分支加独立 key 防止换版后 ResizeObserver 留在旧 video 且不与 StageFrame 重 key')
  assert.match(visualSrc, /liveSpec=\{\{ width: live\.meta\.width, height: live\.meta\.height, fps: live\.meta\.fps \}\}/, '实时分支挂载 MonitorOverlayGuides')
  assert.match(visualSrc, /liveFrameRect=\{live\.frameRect\}/)
})

test('useTargetReferences & TopBarTools：文件名清洗、toBlob 下载提示与实时保存帧回调', () => {
  assert.equal(
    targetRefsMod.sanitizeFrameFilenameSegment('  ../非法:项目*名?"<>|\\test  '),
    '非法_项目_名_test',
  )
  assert.equal(targetRefsMod.sanitizeFrameFilenameSegment('***///...'), 'frame')
  assert.equal(
    targetRefsMod.buildFrameDownloadFilename('演示:项目/A', 'v3', 65.4),
    '演示_项目_A_v3_01-05.400.png',
  )

  const refSrc = readSrc('features/workbench/hooks/modify-target/useTargetReferences.ts')
  assert.match(refSrc, /if \(media instanceof HTMLVideoElement\) \{\s*media\.pause\(\)\s*\}/)
  assert.match(refSrc, /media instanceof HTMLVideoElement && Number\.isFinite\(media\.currentTime\)/)
  assert.match(refSrc, /canvas\.toBlob\(/)
  assert.match(refSrc, /if \(!ctx\) \{\s*setNotice\('保存当前帧失败，无法创建画布上下文'\)/)
  assert.match(refSrc, /已发起下载：\$\{filename\}/)

  const baseProps = {
    aiModifyTargetCapability: { allowed: true },
    onReferenceFrame() {},
    capturing: false,
    onSaveFrame() {},
    liveFrame: true,
    onToggleOverlayGuide() {},
    onToggleImmersive() {},
    overlayGuides: { safeArea: false, thirds: false, mediaFacts: false },
    immersive: false,
    hasTransport: true,
    previewReady: true,
  }
  const htmlWithoutCallback = renderToStaticMarkup(
    React.createElement(tooltipMod.TooltipProvider, null, React.createElement(topBarToolsMod.TopBarTools, baseProps)),
  )
  assert.match(htmlWithoutCallback, /aria-label="保存当前帧 \(PNG\)"[^>]*disabled=""|disabled=""[^>]*aria-label="保存当前帧 \(PNG\)"/)

  const htmlWithCallback = renderToStaticMarkup(
    React.createElement(
      tooltipMod.TooltipProvider,
      null,
      React.createElement(topBarToolsMod.TopBarTools, { ...baseProps, onSaveLiveFrame: async () => {} }),
    ),
  )
  const saveBtn = htmlWithCallback.match(/<button[^>]*aria-label="保存当前帧 \(PNG\)"[^>]*>/)?.[0] ?? ''
  assert.ok(saveBtn, '应渲染保存当前帧按钮')
  assert.doesNotMatch(saveBtn, /\sdisabled=""/, '传入 onSaveLiveFrame 后实时模式保存按钮应启用')
})

/* ------------------------------------------------------------------ */
/* 3. 实时取帧取消 + 直接编辑防并发/回滚 + 历史预览续期更新 URL         */
/* ------------------------------------------------------------------ */

test('captureWorktreeFrame：透传 AbortSignal 到三次 HTTP 请求，并在已取消时立即中止', async () => {
  const seenSignals = []
  const state = { projectId: 'p1', version: 4, sourceHash: 'hash-1', operationBusy: false }
  const shot = {
    projectId: 'p1', baseVersion: 4, sourceHash: 'hash-1', frame: 12,
    width: 1920, height: 1080, fps: 30, dataUrl: 'data:image/png;base64,AA==',
  }
  const http = {
    get: async (_path, opts) => { seenSignals.push(opts?.signal); return state },
    post: async (_path, _body, opts) => { seenSignals.push(opts?.signal); return shot },
  }
  const ac = new AbortController()
  assert.deepEqual(await sourceRenderMod.captureWorktreeFrame(http, 'p1', 12, { signal: ac.signal }), shot)
  assert.deepEqual(seenSignals, [ac.signal, ac.signal, ac.signal])

  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(
    sourceRenderMod.captureWorktreeFrame(http, 'p1', 12, { signal: aborted.signal }),
    (err) => err && err.code === 'aborted',
  )

  const midAbort = new AbortController()
  const httpMid = {
    get: async () => state,
    post: async () => { midAbort.abort(); return shot },
  }
  await assert.rejects(
    sourceRenderMod.captureWorktreeFrame(httpMid, 'p1', 12, midAbort.signal),
    (err) => err && err.code === 'aborted',
  )
})

test('useLivePreview：abortInFlightCaptures 中止控制器并结算挂起截帧；历史预览 renew 返回最新 URL', async () => {
  const c1 = new AbortController()
  const c2 = new AbortController()
  const settled = []
  const active = new Set([
    { controller: c1, settle: (msg) => settled.push(['c1', msg]) },
    { controller: c2, settle: (msg) => settled.push(['c2', msg]) },
  ])
  assert.equal(livePreviewMod.abortInFlightCaptures(active, '实时预览已重新连接'), 2)
  assert.equal(active.size, 0)
  assert.equal(c1.signal.aborted, true)
  assert.equal(c2.signal.aborted, true)
  assert.deepEqual(settled, [['c1', '实时预览已重新连接'], ['c2', '实时预览已重新连接']])

  let step = 0
  const start = spy(async () => {
    step += 1
    return { url: step === 1 ? 'http://127.0.0.1:4101/h' : 'http://127.0.0.1:4102/h' }
  })
  const stop = spy(async () => {})
  const leases = livePreviewMod.createHistoricalPreviewLeases({
    startHistoricalLivePreview: start,
    stopHistoricalLivePreview: stop,
  })
  const lease = leases.acquire('p1', 7)
  assert.equal(await lease.start, 'http://127.0.0.1:4101/h')
  assert.equal(await lease.renew(), 'http://127.0.0.1:4102/h', 'renew 应把最新 url 返回给调用方')
  lease.release()
  assert.equal(await lease.renew(), null, '释放后 renew 返回 null 且不再发请求')

  const liveSrc = readSrc('features/workbench/hooks/stage/useLivePreview.ts')
  assert.match(liveSrc, /const commitInFlight = useRef\(false\)/)
  assert.match(liveSrc, /if \(commitInFlight\.current \|\| !origin \|\| !iframeRef\.current\?\.contentWindow\) return false/)
  assert.match(liveSrc, /captureWorktreeFrame\(studioHttpApi\(\)\.http, projectId, r\.frame, \{ signal: controller\.signal \}\)/)

  const dialogSrc = readSrc('features/workbench/components/HistoricalLivePreviewDialog.tsx')
  assert.match(dialogSrc, /rawLease\.renew\(\)\.then\(\(nextUrl\) => \{/)
  assert.match(dialogSrc, /prev\.url === nextUrl \? prev : \{ key: currentKey, url: nextUrl, error: null \}/)
})

test('LiveEditBar & fields：统一 disabled 保护抽屉与撤销、退出/失活重置预览，指针中断触发回滚', () => {
  const barSrc = readSrc('features/workbench/components/stage/live-edit/LiveEditBar.tsx')
  assert.match(barSrc, /const disabled = busy \|\| stale \|\| Boolean\(state\?\.operationBusy\)/)
  assert.match(barSrc, /aria-label="撤销" disabled=\{disabled\}/)
  assert.match(barSrc, /<LayersDrawer live=\{live\} disabled=\{disabled\} \/>/)
  assert.match(barSrc, /<TextDrawer live=\{live\} target=\{textT\} disabled=\{disabled\} \/>/)
  assert.match(barSrc, /<TypeDrawer live=\{live\} disabled=\{disabled\} onAi=\{focusNote\} \/>/)
  assert.match(barSrc, /<ColorDrawer live=\{live\} disabled=\{disabled\} onAi=\{focusNote\} \/>/)
  assert.match(barSrc, /previewResetRef\.current\(\)/)
  assert.match(barSrc, /onCancel=\{live\.previewReset\}/)

  const fieldsSrc = readSrc('features/workbench/components/stage/live-edit/fields.tsx')
  assert.match(fieldsSrc, /onPointerCancel=\{cancelDrag\} onLostPointerCapture=\{cancelDrag\}/)
  assert.match(fieldsSrc, /onPointerCancel=\{cancelLocal\}\s*onLostPointerCapture=\{cancelLocal\}/)
})

/* ------------------------------------------------------------------ */
/* 4. 批注删除/重选与小控件边界修复                                     */
/* ------------------------------------------------------------------ */

test('annotationItems：单条批注前缀微调时仍允许删除并保留当前文本；重选源码排除待替换旧项', () => {
  const entryA = {
    projectId: 'p1', baseVersion: 2, sourceHash: 'h1', fileHash: 'hash-old',
    src: 'src/Title.tsx:10:2', description: '主标题',
  }
  const singleWithEditedPrefix = {
    text: '用户微调过的前缀\n把标题放大一点',
    targetSnapshot: {
      version: 2,
      scope: 'selection',
      references: [],
      sourceNotes: { entries: [entryA], prefix: '原前缀\n' },
      annotation: { label: '主标题', source: entryA },
    },
  }
  const removed = annotationItemsMod.changeAnnotationItem(singleWithEditedPrefix, 0, null)
  assert.deepEqual(removed, {
    text: '用户微调过的前缀\n把标题放大一点',
    targetSnapshot: null,
  })

  // 重选源码：src/Title.tsx 仅有待替换项 0，即使新元素 fileHash 变化也不被旧项 0 阻塞
  const entryB = {
    projectId: 'p1', baseVersion: 2, sourceHash: 'h1', fileHash: 'hash-bg',
    src: 'src/Bg.tsx:5:1', description: '背景',
  }
  const twoFilesDraft = {
    text: '[1] 改标题\n[2] 改背景',
    targetSnapshot: {
      version: 2,
      scope: 'selection',
      references: [],
      sourceNotes: { entries: [entryA, entryB] },
      annotation: { label: '背景', source: entryB },
    },
  }
  const freshTitle = {
    projectId: 'p1', baseVersion: 2, sourceHash: 'h1', fileHash: 'hash-new',
    src: 'src/Title.tsx:12:4', description: '新标题',
  }
  const replaced = annotationItemsMod.changeAnnotationItem(twoFilesDraft, 0, '改新标题', { source: freshTitle })
  assert.equal(replaced.targetSnapshot.sourceNotes.entries[0].fileHash, 'hash-new')
  assert.equal(replaced.targetSnapshot.sourceNotes.entries[0].src, 'src/Title.tsx:12:4')

  // 若另一条未替换项仍在 src/Title.tsx 且指纹不同，仍应拒绝
  const sameFileDraft = {
    text: '[1] 改标题1\n[2] 改标题2',
    targetSnapshot: {
      version: 2,
      scope: 'selection',
      references: [],
      sourceNotes: {
        entries: [
          entryA,
          { ...entryA, src: 'src/Title.tsx:20:2', description: '副标题' },
        ],
      },
      annotation: { label: '副标题', source: entryA },
    },
  }
  assert.throws(
    () => annotationItemsMod.changeAnnotationItem(sameFileDraft, 0, '冲突', { source: freshTitle }),
    /同一源码文件已变化/,
  )
})

test('AnnotationDetails / useAnnotationItems / FrameShortcut：删除不阻塞、Esc 阻止穿透、切媒体清空旧画布', () => {
  const detailsSrc = readSrc('features/workbench/components/rightpanel/AnnotationDetails.tsx')
  assert.match(detailsSrc, /if \(name === '删除'\) \{ setEdit\(\{ index, snapshot, text: '', remove: true \}\); return \}/)

  const hookSrc = readSrc('features/workbench/hooks/modify-target/useAnnotationItems.ts')
  assert.match(hookSrc, /if \(event\.key === 'Escape' && !event\.isComposing && !event\.defaultPrevented\) \{\s*event\.preventDefault\(\)\s*cancel\(\)\s*\}/)

  const shortcutSrc = readSrc('features/workbench/components/rightpanel/FrameShortcut.tsx')
  assert.match(shortcutSrc, /const \[drawn, setDrawn\] = useState<\{ media: HTMLVideoElement; stamp: string \} \| null>\(null\)/)
  assert.match(shortcutSrc, /const stamp = media instanceof HTMLVideoElement && drawn\?\.media === media \? drawn\.stamp : ''/)
  assert.match(shortcutSrc, /if \(ctx\) ctx\.clearRect\(0, 0, ctx\.canvas\.width, ctx\.canvas\.height\)/)
})

test('第 4 轮交叉复核回归：实时保存帧透传、换版不重 key、StrictMode 不清 src、启停无死锁、提交锁可结算', () => {
  const wbSrc = readSrc('features/workbench/Workbench.tsx')
  assert.match(wbSrc, /liveFrame: liveFrameReady \? \{ get seconds\(\) \{ return live\.clock\.getTime\(\) \}, get frame\(\) \{ return Math\.round\(live\.clock\.getTime\(\) \* live\.fps\) \}, pause: live\.pause, capture: live\.capture \} : null/)

  const targetRefSrc = readSrc('features/workbench/hooks/modify-target/useTargetReferences.ts')
  assert.match(targetRefSrc, /if \(liveFrame\) \{\s*if \(!liveFrame\.capture\) \{\s*setNotice\('当前实时预览暂不支持导出单帧'\)/)

  const visualSrc = readSrc('features/workbench/components/stage/MonitorVisual.tsx')
  assert.match(visualSrc, /<StageFrame clock=\{clock\} key=\{`film:\$\{viewedPreview\.id\}`\}/)
  assert.match(visualSrc, /<MonitorOverlayGuides\s+key=\{`guides:\$\{viewedPreview\.id\}`\}/)

  const compareSrc = readSrc('features/workbench/components/WorkbenchPreviewCompare.tsx')
  assert.match(compareSrc, /queueMicrotask\(\(\) => \{\s*for \(const v of candidates\) \{\s*if \(v\.isConnected\) continue/)
  assert.match(compareSrc, /const regionToAttach = isBaseline && nearRegionTime \? bbox : null/)

  const liveSrc = readSrc('features/workbench/hooks/stage/useLivePreview.ts')
  assert.match(liveSrc, /const waitStop = devUrl \? Promise\.resolve\(\) : livePreviewLeases\.awaitStop\(connKey\)\s*return waitStop\.then\(\(\) => \{[\s\S]*?const actual = studioHttpApi\(\)\.task\.startLivePreview\(connKey\)\s*if \(!devUrl\) livePreviewLeases\.trackRequest\(connKey, actual\)/)
  assert.match(liveSrc, /stop: \(key\) => studioHttpApi\(\)\.task\.stopLivePreview\(key\)\.catch\(\(\) => \{\}\)/)
  assert.match(liveSrc, /case 'ready':[\s\S]{0,160}if \(commitInFlight\.current\) settleCommit\(\)/)

  const barSrc = readSrc('features/workbench/components/stage/live-edit/LiveEditBar.tsx')
  assert.match(barSrc, /if \(disabled && !prevDisabledRef\.current\) previewResetRef\.current\(\)/)
})
