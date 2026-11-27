// 这些文件是本地已知仓库的固定快照，不接受任意仓库源码执行。
const files: Record<string, (() => Promise<unknown>) | undefined> = import.meta.glob('../../../fx-original/remotion-scenes/src/scenes/**/*.tsx')
const shotcraftFiles: Record<string, (() => Promise<unknown>) | undefined> = import.meta.glob('../../../fx-original/video-shotcraft/demos/**/*.tsx')
import shotcraftMap from '@/fx-original/video-shotcraft/scene-map.json'
import kitCatalog from '../../../../../backend/remotion/kit/v2/library/catalog.json'

/* kit 由后端离线 worker 执行；前端只读同源清单，不把整套 kit 再装进界面进程。 */
type SceneDescriptor = { loader?: () => Promise<unknown>; exportName: string; durationExport?: string; width: number; height: number }

export function originalSceneLoader(sourceProject?: string, sourcePath?: string): SceneDescriptor | null {
  if (!sourcePath) return null
  if (sourceProject === 'fengmotion-kit-v2') {
    const item = kitCatalog.items.find((entry) => entry.sourcePath === sourcePath)
    return item ? { exportName: item.preview.exportName, width: item.preview.width, height: item.preview.height } : null
  }
  if (sourceProject === 'remotion-scenes' && sourcePath.startsWith('src/scenes/')) {
    const loader = files[`../../../fx-original/remotion-scenes/${sourcePath}`]
    return loader ? { loader, exportName: sourcePath.split('/').pop()!.replace(/\.tsx$/i, ''), width: 1280, height: 720 } : null
  }
  if (sourceProject === 'video-shotcraft') {
    const info = (shotcraftMap as Record<string, {module: string; export: string; durationExport?: string}>)[sourcePath]
    const loader = info && shotcraftFiles[`../../../fx-original/video-shotcraft/${info.module}`]
    return loader ? { loader, exportName: info.export, durationExport: info.durationExport, width: 1920, height: 1080 } : null
  }
  return null
}
