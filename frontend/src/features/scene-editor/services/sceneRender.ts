/* 合成组件连带 remotion / @remotion/media / mediabunny：只在真正渲染时按需加载，
   工作台静态取 readEditorRenders / editorRenderVisuals 不会把它们打进主包。 */
import { resolveDocument } from './sceneEditorService'
import { importFiles, updateAsset, getFileURL } from '@/features/assets/services/assetApiService'
import type { SceneDocument } from '@/features/scene-editor/model/types'
import { studioHttpApi } from '@/api'
/* 试片记录的读写在 documentStore 里（无渲染依赖），这里转出并复用写入，
   好让工作台的判定逻辑能在纯 Node 环境下被测试。 */
import { readEditorRenders, writeEditorRender, type EditorRenderRecord } from './documentStore'
export type { EditorRenderRecord }
export { readEditorRenders }

/* Remotion 用量上报兜底。
   @remotion/web-renderer 4.0.519 在 renderStillOnWeb / renderMediaOnWeb 成功后调用 sendUsageEvent()，
   向 https://www.remotion.pro/api/track/register-usage-point 发 POST（dist/esm/index.mjs:1465）；
   成功路径的调用没有 .catch（index.mjs:5852、5865、5884、6134），网络被拦时重试 3 次（1/2/4 秒）后抛出，
   成为未处理的 TypeError。两个函数都没有关闭上报的参数：isProduction 只写进上报内容，
   licenseKey 为 null 时照样上报（index.mjs:1516–1540）；不替作者填任何 licenseKey。
   这个 Promise 不交给调用方，所以只能在渲染结束后的有限时间内，把这类网络失败的未处理异常降级为警告。 */
const USAGE_REPORT_WINDOW_MS = 60_000
const USAGE_REPORT_FAILURE = /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource|Request timed out after 10 seconds)/
let usageReportUntil = 0
let usageGuardInstalled = false
export function isUsageReportFailure(reason: unknown, now: number, until: number): boolean {
  return now <= until && reason instanceof Error && USAGE_REPORT_FAILURE.test(reason.message)
}
function expectUsageReport() {
  usageReportUntil = Date.now() + USAGE_REPORT_WINDOW_MS
  if (usageGuardInstalled || typeof window === 'undefined') return
  usageGuardInstalled = true
  window.addEventListener('unhandledrejection', (event) => {
    if (!isUsageReportFailure(event.reason, Date.now(), usageReportUntil)) return
    event.preventDefault()
    console.warn('[scene-render] Remotion 用量上报未送达，已忽略；导出结果不受影响。', event.reason)
  })
}
export async function renderScene(
  document: SceneDocument,
  kind: 'still' | 'video',
  time: number,
  signal: AbortSignal,
  onProgress: (p: number) => void,
) {
  if (document.engine !== 'remotion') throw Error('HTML 源场景尚未接入视频渲染器，请导出工程包。')
  const doc = await resolveDocument(document)
  const missing = doc.layers.find((l) => l.visible && ['image', 'video', 'audio'].includes(l.kind) && !l.src)
  if (missing) throw Error(`图层“${missing.name}”还没有绑定素材。`)
  const [renderer, { SceneComposition }] = await Promise.all([
    import('@remotion/web-renderer'),
    import('@/features/scene-editor/components/SceneComposition'),
  ])
  await Promise.all([
    window.document.fonts.load('800 24px FengEditorDisplay'),
    window.document.fonts.load('900 24px FengEditorCJK'),
  ])
  const composition = {
    id: doc.id.replace(/[^a-zA-Z0-9-]/g, '-'),
    component: SceneComposition,
    defaultProps: { document: doc },
    width: doc.width,
    height: doc.height,
    fps: doc.fps,
    durationInFrames: Math.max(1, Math.round(doc.durationSeconds * doc.fps)),
  }
  /* 渲染不论成败都会触发一次上报：渲染前就打开兜底窗口，结束后再顺延 60 秒（见文件顶部说明）。 */
  expectUsageReport()
  if (kind === 'still') {
    const result = await renderer.renderStillOnWeb({
      composition,
      inputProps: { document: doc },
      frame: Math.min(composition.durationInFrames - 1, Math.round(time * doc.fps)),
      signal,
    }).finally(expectUsageReport)
    return { blob: await result.blob({ format: 'png' }), name: `${doc.name}.png`, record: null }
  }
  const support = await renderer.canRenderMediaOnWeb({
    width: doc.width,
    height: doc.height,
    container: 'mp4',
    videoCodec: 'h264',
  })
  if (!support.canRender) throw Error(support.issues.map((i) => i.message).join('；'))
  const result = await renderer.renderMediaOnWeb({
    composition,
    inputProps: { document: doc },
    container: 'mp4',
    videoCodec: 'h264',
    signal,
    onProgress: (p) => onProgress(p.progress),
    pageResponsiveness: 'high',
  }).finally(expectUsageReport)
  const blob = await result.getBlob()
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
  const name = `${doc.name}.mp4`
  const file = new File([blob], name, { type: 'video/mp4' })
  const [library, directory] = await Promise.allSettled([
    importFiles([file], () => {}, { projectId: doc.projectId }),
    studioHttpApi().artifacts.upload(doc.projectId, file, 'renders'),
  ])
  const warnings: string[] = []
  if (directory.status === 'rejected') warnings.push('项目目录副本保存失败：' + String(directory.reason))
  const saved = library.status === 'fulfilled' ? library.value.created[0] : undefined
  if (!saved) {
    const reason = library.status === 'rejected' ? library.reason : library.value.failed[0]?.error
    warnings.push('素材库保存失败：' + String(reason ?? '未知原因'))
    return { blob, name, record: null, directorySaved: directory.status === 'fulfilled', warnings }
  }
  try {
    await updateAsset(saved.id, {
      sourceType: 'generated',
      refs: [{ kind: 'project', id: doc.projectId, label: doc.name }],
      tags: ['编辑器导出'],
    })
  } catch (error) {
    warnings.push('素材已保存，标签更新失败：' + String(error))
  }
  const old = readEditorRenders(doc.projectId)
  const record: EditorRenderRecord = {
    id: crypto.randomUUID(),
    projectId: doc.projectId,
    sceneId: doc.id,
    sceneName: doc.name,
    assetId: saved.id,
    createdAt: new Date().toISOString(),
    revision: old.filter((r) => r.sceneId === doc.id).length + 1,
    document: structuredClone(document),
  }
  writeEditorRender(record)
  return { blob, name, record, directorySaved: directory.status === 'fulfilled', warnings }
}
export async function editorRenderVisuals(projectId: string) {
  const rows = readEditorRenders(projectId)
  return Promise.all(
    rows.map(async (r) => ({
      id: `editor:${r.id}`,
      tier: 'proof' as const,
      tierLabel: '编辑器试片',
      name: `${r.sceneName} · 试片 ${r.revision}`,
      media: 'video' as const,
      file: (await getFileURL(r.assetId)) ?? '',
      assetId: r.assetId,
      runId: r.id,
      artifactId: r.sceneId,
      workflowId: '',
      revision: r.revision,
      createdAt: r.createdAt,
      artifactKind: 'editor-render',
      stale: false,
      origin: 'editor' as const,
    })),
  ).then((items) => items.filter((i) => i.file))
}
