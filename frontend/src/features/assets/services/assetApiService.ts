/**
 * 素材库的**服务端**数据源（替代 IndexedDB）。
 *
 * 为什么单独一层，而不是让视图直接调 `studioHttpApi().assets`：
 *   1. 视图用的是本地模型 `MyAsset`（`createdAt` 是毫秒数、有 `filePath`/`builtin` 等字段），
 *      后端用的是契约模型 `Asset`（ISO 8601、`fileUrl`/`demo`）。转换只在这里做一次，
 *      视图不必知道两套模型的差异，也不必到处补默认值。
 *   2. 转换里的每个「补默认值」都是风险点。这里的原则是：**读不到就如实留空/报错**，
 *      不把 0 或空串伪装成真实值 —— 否则「时长 0 秒」和「时长未知」在界面上无法区分。
 *
 * 与旧 `assetService.ts`（IndexedDB）的关系：两者接口形状刻意保持一致（`listAssets` 等），
 * 迁移完成前可以并存；迁移后 IndexedDB 只读保留，不再写入。
 */
import { ApiError, isApiError, studioHttpApi } from '@/api'
import { toApiError } from '@/api/errors'
import { reportUploadBatch } from './uploadProgress'
import { legacyPage, LIBRARY_PAGE_SIZE, type LibraryPage } from '../model/assetPaging'
import type { Asset as ServerAsset, AssetUpdateRequest, AssetLibraryQuery, Page } from '@/api/contracts'
import type {
  AssetRefKind,
  AvailabilityStatus,
  LicenseStatus,
  MediaType,
  MyAsset,
  ProcessingStatus,
  ReviewStatus,
  SourceType,
} from '@/features/assets/model/myAssets'

/** 视图用的文件夹形状（与旧 IndexedDB 的 `FolderRow` 对齐，`createdAt` 仍是毫秒数）。 */
export interface FolderRow {
  id: string
  name: string
  createdAt: number
}

/** 后端审核状态与本地模型完全同名（五值），这里只做类型收窄，不映射取值。 */
function asReviewStatus(value: string): ReviewStatus {
  switch (value) {
    case 'none':
    case 'pending':
    case 'needs_review':
    case 'approved':
    case 'rejected':
      return value
    default:
      // 后端新增了本地还没跟上的取值：不猜，落在「未提审」而不是「已通过」。
      return 'none'
  }
}

function asProcessingStatus(value?: string): ProcessingStatus {
  switch (value) {
    case 'pending':
    case 'processing':
    case 'ready':
    case 'failed':
      return value
    default:
      return 'ready'
  }
}

function asAvailability(value?: string): AvailabilityStatus {
  switch (value) {
    case 'enabled':
    case 'disabled':
    case 'deprecated':
      return value
    default:
      return 'enabled'
  }
}

function asRefKind(value: string): AssetRefKind {
  switch (value) {
    case 'project':
    case 'scene':
    case 'workflow':
    case 'reference':
    case 'task':
      return value
    default:
      return 'task'
  }
}

function asSourceType(value: string): SourceType {
  // 契约有 sample，本地模型没有；演示标记由 demo 单独承载，来源仍按「内置」处理。
  if (value === 'imported') return 'imported'
  if (value === 'generated') return 'generated'
  return 'builtin'
}

function asLicenseStatus(value: string): LicenseStatus {
  switch (value) {
    case 'allowed':
    case 'attribution_required':
    case 'restricted':
    case 'unknown':
      return value
    default:
      return 'unknown'
  }
}

function asMediaType(value: string): MediaType {
  switch (value) {
    case 'image':
    case 'video':
    case 'audio':
    case 'font':
    case 'doc':
      return value
    default:
      return 'doc'
  }
}

/**
 * 把服务端素材转成视图模型。
 *
 * 时间：后端是 ISO 8601，视图用毫秒数（契约 README §6 的单位差异，在适配层转换）。
 * 文件地址：后端给的是相对路径，这里补成完整 URL —— `<video src>` / `<img src>`
 * 直接加载，打包态后端端口是动态的，拼相对路径会打到前端 dev server 上。
 */
function toMyAsset(asset: ServerAsset): MyAsset {
  return {
    id: asset.id,
    name: asset.name,
    // 保留服务端返回的真实 fileUrl（如 /api/assets/{id}/content），预览组件通过 getFileURL 转成带宿主机端口的完整 URL。
    filePath: asset.fileUrl || `/api/assets/${asset.id}/content`,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    mediaType: asMediaType(asset.mediaType),
    thumbnailPath: asset.thumbnailUrl ?? undefined,
    // 后端没解析出时长时是 null：不填 0，否则界面会显示「0:00」而不是「未知」。
    duration: asset.durationMs == null ? undefined : asset.durationMs / 1000,
    width: asset.width ?? undefined,
    height: asset.height ?? undefined,
    tags: asset.tags ?? [],
    folderId: asset.folderId ?? null,
    projectId: asset.projectId ?? null,
    sourceType: asSourceType(asset.sourceType),
    processingStatus: asProcessingStatus(asset.processingStatus),
    processingError: asset.processingError ?? undefined,
    availability: asAvailability(asset.availability),
    licenseStatus: asLicenseStatus(asset.licenseStatus),
    licenseDetails: asset.licenseDetails ?? undefined,
    reviewStatus: asReviewStatus(asset.reviewStatus),
    contentHash: asset.contentHash ?? undefined,
    createdAt: Date.parse(asset.createdAt),
    updatedAt: asset.updatedAt ? Date.parse(asset.updatedAt) : undefined,
    lastUsedAt: asset.lastUsedAt == null ? undefined : Date.parse(asset.lastUsedAt),
    refs: (asset.refs ?? []).map((ref) => ({
      kind: asRefKind(ref.kind),
      id: ref.id,
      label: ref.label,
    })),
    // 「内置」在视图里表示「种子素材，删除后不恢复」；服务端用 sourceType 表达来源，
    // 演示标记另有 demo 字段，这里按来源判断，不混同。
    builtin: asset.sourceType === 'builtin',
    demo: Boolean(asset.demo),
  }
}

/** 后端素材的完整访问地址（供 `<video>` / `<img>` 直接使用）。 */
export function assetContentUrl(assetId: string): string {
  return studioHttpApi().assets.contentUrl(assetId)
}

/** 素材内容地址缺失时的回退（内置种子素材可能只有外链）。 */
export function assetThumbUrl(assetId: string): string {
  return studioHttpApi().assets.thumbnailUrl(assetId)
}

/** 只解析清单中的素材。只有缺少批量端点的旧服务才逐条查，网络错误不能伪装成已删除。 */
export async function pendingLibraryAssets(ids: string[], signal: AbortSignal): Promise<MyAsset[]> {
  const unique = [...new Set(ids)]
  if (!unique.length) return []
  signal.throwIfAborted()
  const api = studioHttpApi().assets
  let records: ServerAsset[]
  try {
    records = await api.batchGet(unique, { signal })
  } catch (error) {
    if (!isApiError(error) || (error.httpStatus !== 404 && error.httpStatus !== 405)) throw error
    records = []
    for (const id of unique) {
      signal.throwIfAborted()
      try {
        const record = await api.get(id, { signal })
        if (record?.id !== id) throw ApiError.malformed(200)
        records.push(record)
      } catch (failure) {
        if (!isApiError(failure) || failure.httpStatus !== 404) throw failure
      }
    }
  }
  const expected = new Set(unique)
  return records.map(record => {
    if (!record || !expected.delete(record.id) || !record.name
      || !['pending', 'processing', 'ready', 'failed'].includes(record.processingStatus)
      || !['enabled', 'disabled', 'deprecated'].includes(record.availability)) {
      throw ApiError.malformed(200)
    }
    return toMyAsset(record)
  })
}

/** 首屏只取一页。旧服务忽略 view，沿首个游标继续，筛选时复用该次成功读取的结果。 */
export async function readLibraryPage(query: AssetLibraryQuery, signal: AbortSignal): Promise<LibraryPage> {
  const page = await studioHttpApi().assets.browse(query, LIBRARY_PAGE_SIZE, signal)
  signal.throwIfAborted()
  if (!('libraryTotal' in page)) return legacyPage(await readAllPages(page, signal), query)
  if (new Set(page.items.map(item => item.id)).size !== page.items.length || page.items.some(item => !item.id)) {
    throw new Error('素材列表有重复或无效的记录，请重试')
  }
  return { ...page, items: page.items.map(toMyAsset) }
}

/** 仅供需要完整集合的旧调用方使用。终止条件由服务游标决定，卡住的游标或没有进展的页视为错误。 */
async function readAllPages(first: Page<ServerAsset>, signal?: AbortSignal): Promise<MyAsset[]> {
  const api = studioHttpApi().assets
  const byId = new Map<string, MyAsset>()
  const cursors = new Set<string>()
  let page = first
  while (true) {
    signal?.throwIfAborted()
    const previous = byId.size
    for (const item of page.items) byId.set(item.id, toMyAsset(item))
    const cursor = page.nextCursor
    if (!cursor) break
    if (cursors.has(cursor) || byId.size === previous) throw new Error('素材分页没有前进，请重试')
    cursors.add(cursor)
    page = await api.list({ cursor, limit: 200, include: 'refs' }, { signal })
  }
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
}

export async function listAssets(signal?: AbortSignal): Promise<MyAsset[]> {
  const first = await studioHttpApi().assets.list({ limit: 200, include: 'refs' }, { signal })
  return readAllPages(first, signal)
}

/** 文件夹列表。 */
export async function listFolders(signal?: AbortSignal): Promise<FolderRow[]> {
  const folders = await studioHttpApi().assets.folders.listFolders({ signal })
  return folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    createdAt: Date.parse(folder.createdAt),
  }))
}

/**
 * 更新素材。
 *
 * 视图传的是本地补丁（`{ tags }` / `{ folderId }` / `{ lastUsedAt }` 等），
 * 这里翻译成契约请求。**注意 `folderId: null` 表示「移回根目录」，不是「不改」**，
 * 所以只有补丁里真的带了 folderId 才转发。
 */
export async function updateAsset(id: string, patch: Partial<MyAsset>): Promise<MyAsset | null> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name
  if (patch.tags !== undefined) body.tags = patch.tags
  if (patch.folderId !== undefined) body.folderId = patch.folderId ?? ''
  // 同为三态：null 表示改为未归属，所以转成空串而不是不发
  if (patch.projectId !== undefined) body.projectId = patch.projectId ?? ''
  if (patch.licenseStatus !== undefined) body.licenseStatus = patch.licenseStatus
  if (patch.licenseDetails !== undefined) body.licenseDetails = patch.licenseDetails
  if (patch.reviewStatus !== undefined) body.reviewStatus = patch.reviewStatus
  if (patch.availability !== undefined) body.availability = patch.availability
  // 处理状态正常由解析任务写；迁移场景需要把「旧版已解析完的素材」标为 ready，
  // 否则它的审核状态永远无法写入（契约要求先 ready 才能通过审核）。
  if ((patch as { processingStatus?: string }).processingStatus !== undefined) {
    body.processingStatus = (patch as { processingStatus?: string }).processingStatus
  }
  // 「最近使用」由服务端按 touchLastUsed 置为当前时间，不接受客户端指定时刻。
  if (patch.lastUsedAt !== undefined) body.touchLastUsed = true
  if (Object.keys(body).length === 0) return null

  const api = studioHttpApi().assets
  // 乐观锁必须带当前 etag：不带就会用旧状态覆盖别处的修改。
  const current = await api.get(id)
  const updated = await api.update(id, body as AssetUpdateRequest, current.etag)
  return updated ? toMyAsset(updated) : null
}

/** 收藏标记在 tags 里的字面量（与视图层 `MyAsset.tags` 约定一致）。 */
export const FAVORITE_TAG = '★'

/**
 * 在一组标签上做收藏的增量变化（纯函数）：只增删 `★`，其余标签原样保留。
 *
 * <p>导出供回归测试：无论传入什么，输出与输入的差异必须只有「多一个 ★」或「少一个 ★」。</p>
 */
export function applyFavoriteDelta(tags: readonly string[], favorited: boolean): string[] {
  const others = tags.filter((t) => t !== FAVORITE_TAG)
  return favorited ? [...others, FAVORITE_TAG] : others
}

/**
 * 切换收藏（#11）：**先读新鲜记录，再在其 tags 上做增量**，然后带它的 etag 提交。
 *
 * <p>不能拿本地快照的 `tags` 整体覆盖：另一个窗口刚加的标签会被这次 PUT 抹掉。
 * 服务端 `tags` 字段是整体替换语义，所以「增量」只能在客户端算 —— 基于刚 GET 到的最新值
 * 只增 / 删一个 `★`，再带上它的 etag；若在这中间又有人改了，etag 不匹配会被拒绝，而不是静默覆盖。</p>
 *
 * @param prefer 显式指定目标状态；不传则按服务端当前值取反。
 */
export async function toggleAssetFavorite(id: string, prefer?: boolean): Promise<MyAsset | null> {
  const api = studioHttpApi().assets
  const fresh = await api.get(id)
  const favorited = prefer ?? !fresh.tags.includes(FAVORITE_TAG)
  const tags = applyFavoriteDelta(fresh.tags, favorited)
  const updated = await api.update(id, { tags } as AssetUpdateRequest, fresh.etag)
  return updated ? toMyAsset(updated) : null
}

/** 批量移动文件夹或增删标签：优先调服务端 `/assets/batch-update`，返回更新成功的素材与失败原因。 */
export async function batchUpdateAssets(
  ids: string[],
  spec: { folderId?: string | null; projectId?: string | null; addTags?: string[]; removeTags?: string[] },
): Promise<{ updated: MyAsset[]; failed: { id: string; error: string }[] }> {
  const api = studioHttpApi().assets
  if (typeof api.batchUpdate === 'function') {
    const res = await api.batchUpdate({ ids, ...spec })
    const updated: MyAsset[] = []
    const failed: { id: string; error: string }[] = []
    for (const id of ids) {
      const item = res.results?.find(result => result.id === id)
      if (item?.ok && item.asset) updated.push(toMyAsset(item.asset))
      else failed.push({ id, error: item?.error ?? '未收到更新确认，请刷新后重试' })
    }
    return { updated, failed }
  }
  const updated: MyAsset[] = []
  const failed: { id: string; error: string }[] = []
  for (const id of ids) {
    try {
      const next = await updateAsset(id, {
        ...(spec.folderId !== undefined ? { folderId: spec.folderId } : {}),
        ...(spec.projectId !== undefined ? { projectId: spec.projectId } : {}),
      })
      if (next) updated.push(next)
    } catch (err) {
      failed.push({ id, error: err instanceof Error ? err.message : '更新失败' })
    }
  }
  return { updated, failed }
}

/** 把视频素材登记为参考片（复用同一 assetId，不重复上传文件）。 */
export async function registerAssetAsReference(
  assetId: string,
  title?: string,
): Promise<{ videoId: string; title: string; deduped: boolean }> {
  const res = await studioHttpApi().library.reference.registerVideoFromAsset(assetId, title)
  return {
    videoId: String(res.video?.id ?? ''),
    title: String(res.video?.title ?? title ?? ''),
    deduped: Boolean(res.deduped),
  }
}

/** 批量删除：逐项结果由服务端返回，这里只把失败的原因抛出给调用方展示。 */
export async function removeAssets(ids: string[]): Promise<{ failed: { id: string; error: string }[] }> {
  const result = await studioHttpApi().assets.batchRemove(ids)
  const failed = result.results
    .filter((item) => !item.ok)
    .map((item) => ({ id: item.id, error: item.error ?? '删除失败' }))
  return { failed }
}

/**
 * 导入文件。
 *
 * 走单请求 multipart（后端 `POST /assets`）。进度按「第几个文件」报告而不是百分比：
 * 服务端不返回单请求上传的中间进度，编一个百分比不如如实说「正在读取第 2 / 5 个」。
 *
 * 命中去重时后端返回已有素材且 `deduped=true`，这里不额外提示 —— 由调用方按
 * 「本次导入 N 个，其中 M 个已存在」的方式展示。
 */
export interface ImportFailure {
  name: string
  error: string
}

/**
 * 导入文件。
 *
 * 走单请求 multipart（后端 `POST /assets`）。进度按「第几个文件」报告而不是百分比：
 * 服务端不返回单请求上传的中间进度，编一个百分比不如如实说「正在读取第 2 / 5 个」。
 *
 * **失败不抛出，而是通过回调与返回值一并报告**：界面上一个文件失败不该让整批中断。
 * 但调用方必须能看到失败原因 —— 迁移场景需要它，否则失败会被报成含糊的
 * 「服务端未返回素材」，掩盖真正原因（例如类型不支持、连接失败）。
 */
export async function importFiles(
  files: File[],
  onEvent: (e: { phase: 'queued' | 'reading' | 'done' | 'error'; name: string; index: number; error?: string }) => void,
  options: { keepSeparateRecord?: boolean; folderId?: string | null; projectId?: string | null } = {},
): Promise<{ created: MyAsset[]; failed: ImportFailure[] }> {
  const api = studioHttpApi().assets
  const created: MyAsset[] = []
  const failed: ImportFailure[] = []
  const report = options.keepSeparateRecord ? null : reportUploadBatch(files.length, 'assets', options.projectId)
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    onEvent({ phase: 'reading', name: file.name, index })
    try {
      // uploadFile 只回传 uploadId/assetId，完整对象要再取一次。
      // assetId 为 null 说明服务端没生成素材（例如去重未命中且合并失败），如实报错。
      // 迁移走单请求上传（带 keepSeparateRecord）；普通导入仍走分片上传。
      const asset = options.keepSeparateRecord
        ? await api.uploadOne(file, { keepSeparateRecord: true })
        : await (async () => {
            const result = await api.uploadFile(file, { folderId: options.folderId, projectId: options.projectId })
            if (!result.assetId) {
              throw new Error('服务端未返回素材 ID')
            }
            return api.get(result.assetId)
          })()
      created.push(toMyAsset(asset))
      report?.('done')
      onEvent({ phase: 'done', name: file.name, index })
    } catch (error) {
      const message = error instanceof Error ? error.message : '导入失败'
      report?.(toApiError(error).isAborted ? 'cancelled' : 'failed')
      failed.push({ name: file.name, error: message })
      onEvent({ phase: 'error', name: file.name, index, error: message })
    }
  }
  return { created, failed }
}

/** 新建文件夹。 */
export async function createFolder(name: string): Promise<FolderRow> {
  const folder = await studioHttpApi().assets.folders.createFolder(name)
  return { id: folder.id, name: folder.name, createdAt: Date.parse(folder.createdAt) }
}

/** 重命名文件夹。 */
export async function renameFolder(id: string, name: string): Promise<void> {
  await studioHttpApi().assets.folders.renameFolder(id, name)
}

/** 删除文件夹；返回被移回根目录的素材数。 */
export async function deleteFolder(id: string): Promise<void> {
  // 后端会把文件夹内的素材移回根目录并返回 movedAssets；
  // 客户端契约未冻结该响应，这里不依赖它的具体字段。
  await studioHttpApi().assets.folders.removeFolder(id)
}

/** 打开素材本体所需的地址（`<video>` / `<img>` / 新窗口打开共用）。 */
export async function getFileURL(id: string): Promise<string | null> {
  return assetContentUrl(id)
}

/** 缩略图地址；没有缩略图时返回 null，界面回退到类型图标。 */
export async function getThumbURL(id: string): Promise<string | null> {
  try {
    const asset = await studioHttpApi().assets.get(id)
    return asset.thumbnailUrl ? assetThumbUrl(id) : null
  } catch {
    return null
  }
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—'
  if (n < 1024) return `${n} B`
  // 对齐原型 fmtBytes：KB 10 以下保留一位小数；MB 始终一位小数（18.4 MB / 32.5 MB）；GB 两位
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`
  return `${(n / 1073741824).toFixed(2)} GB`
}

export function formatDur(sec?: number): string {
  if (sec == null || !Number.isFinite(sec)) return '—'
  const total = Math.round(sec)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** 内置种子已由后端提供，前端不再往库里种数据。保留空实现让调用方无需分支。 */
export async function initLibrary(): Promise<void> {
  // 服务端素材库无需客户端初始化；这里刻意留空而不是删掉调用点，
  // 因为迁移期两个数据源可能并存，调用点保持统一形状更容易替换。
}

/** 采集内置素材海报：服务端已提供 thumbnail，前端不再截帧。 */
export async function captureBuiltinPoster(): Promise<string | null> {
  return null
}

/** 只有服务端知道哪些素材共用一个存储路径，不能用列表中的 sizeBytes 推算。 */
export async function assetStats(signal?: AbortSignal) {
  const { total, originalFiles, originalBytes } = await studioHttpApi().assets.facets({ signal })
  const valid = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  if (!valid(total)) throw new Error('素材数量无效')
  if (originalFiles === undefined && originalBytes === undefined) {
    return { count: total, files: null, bytes: null }
  }
  if (!valid(originalFiles) || !valid(originalBytes) || originalFiles > total
    || (originalFiles === 0 && (total > 0 || originalBytes !== 0))) {
    throw new Error('素材原文件统计无效')
  }
  return { count: total, files: originalFiles, bytes: originalBytes }
}
