import '@/features/assets/styles/myassets/page-chrome.css'
import { useRef, useState } from 'react'
import { type MyAsset } from '@/features/assets/model/myAssets'
import { Icon } from '@/features/assets/components/AssetIcon'
import { useAssetNavigation } from './hooks/useAssetNavigation'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { AssetInspector } from '@/features/assets/components/AssetInspector'
import { AssetCanvas } from '@/features/assets/components/AssetCanvas'
import { AssetsToolbar } from '@/features/assets/components/AssetsToolbar'
import { AssetSpecialist } from './components/AssetSpecialist'
import './styles/myassets/library.css'
import './styles/myassets/library-polish.css'
import { LibraryHeaderTabs } from '@/features/library/LibraryHeaderTabs'
import type { ViewId } from '@/shared/navigation/views'
import { type ProjectOption, type TreeEntry, nodeLabel } from '@/features/assets/model/assetTree'
import { summarizeBatchSelection, useAssetActions } from '@/features/assets/hooks/useAssetActions'
import { useAssetImport } from '@/features/assets/hooks/useAssetImport'
import { useAssetMigration } from '@/features/assets/hooks/useAssetMigration'
import { useAssetCollections } from '@/features/assets/hooks/useAssetCollections'
import { useAssetEscape } from '@/features/assets/hooks/useAssetEscape'
import { useAssetThumbs } from '@/features/assets/hooks/useAssetThumbs'
import { useAssetLoad } from '@/features/assets/hooks/useAssetLoad'
import { useAssetPendingPick } from '@/features/assets/hooks/useAssetPendingPick'
import { AssetsOrgPanel } from '@/features/assets/components/AssetsOrgPanel'
import { importDestination } from './model/assetDestination'
import { AssetImportStatus } from '@/features/assets/components/AssetImportStatus'

const NO_PROJECTS: ProjectOption[] = []

/**
 * @param projects         项目列表（来自项目接口），用于「项目」分组与移至项目
 * @param currentProjectId 从项目里打开时的当前项目；默认就停在这个项目的分类上
 */
export function Assets({
  projects = NO_PROJECTS,
  currentProjectId = null,
  onSwitchLibrary,
  onBack,
  backLabel,
}: {
  projects?: ProjectOption[]
  currentProjectId?: string | null
  onSwitchLibrary?: (id: ViewId) => void
  onBack?: () => void
  backLabel?: string
} = {}) {
  const [migrating, setMigrating] = useState(false)
  const [migrationDone, setMigrationDone] = useState(0)
  const { node, setNode, typeFilter, setTypeFilter, search, setSearch, sortKey, setSortKey,
    viewMode, setViewMode, query, goToPage, storageKey } = useAssetNavigation(currentProjectId)
  const [pop, setPop] = useState<'type' | 'sort' | null>(null)
  /* 对齐原型 shots/library.png：分类收进顶栏范围下拉弹层，默认不常驻占左栏宽度 */
  const [orgOpen, setOrgOpen] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [detailId, setDetailId] = useState<string | null>(null)
  const [hoveredVideo, setHoveredVideo] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<MyAsset | null>(null)
  const [tagText, setTagText] = useState('')
  const [dockPop, setDockPop] = useState<'folder' | 'project' | 'tag' | 'delete' | null>(null)
  const [dockTagText, setDockTagText] = useState('')

  const { assets, setAssets, folders, setFolders, folderFailure, retryFolders, legacyPending, setLegacyPending,
    migration, setMigration, loadVersion, setLoadVersion, snapshot, busy, loading, loadError, visible } =
    useAssetLoad(query, selected, detailId)
  const detail = assets.find(asset => asset.id === detailId)
  const page = snapshot?.data
  const { counts, countsState: orgState, typeCounts, projectList, tagList, retry: retryOrg } =
    useAssetCollections(orgOpen, projects, page, loadVersion)

  const { setPickMode, enterPick, pickMode, addToPending, pending, exitPick, confirmPick } =
    useAssetPendingPick({ assets, selected, setDetailId, setSelected })

  const inputRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const ownDrag = useRef(false)

  const thumbs = useAssetThumbs(assets)

  useAssetEscape({ orgOpen, setOrgOpen, detailId, dockPop, setDockPop, setDetailId, setPickMode, setPop, setRenaming, setSelected })

  const { runMigration } = useAssetMigration({
    migrating,
    setLegacyPending,
    setLoadVersion,
    setMigrating,
    setMigration,
    setMigrationDone,
  })

  const { onPick, importing, importState, retryImport, dismissImport } = useAssetImport({ dragDepth, ownDrag, setAssets, folderId: node.startsWith('folder:') ? node.slice(7) : null, projectId: node.startsWith('proj:') ? node.slice(5) : null })

  const {
    clearFilter,
    createNewFolder,
    renameExistingFolder,
    removeExistingFolder,
    toggleFav,
    applyPatch,
    moveToFolder,
    moveToProject,
    batchAddTag,
    sendToReference,
    exportList,
    doDelete,
    onGridKeys,
    openDetail,
    toggleSelect,
    copyPath,
    doRename,
  } = useAssetActions({
    assets,
    detailId,
    renameText: '',
    renaming,
    setAssets,
    setDetailId,
    setFolders,
    setNode,
    setRenaming,
    setSearch,
    setSelected,
    setTypeFilter,
    visible,
  })

  const coreNodes: TreeEntry[] = [
    { id: 'all', label: '全部素材', icon: 'layout-grid', count: counts.all },
    { id: 'favorites', label: '收藏', icon: 'star', count: counts.favorites },
    { id: 'recent', label: '最近使用', icon: 'history', count: counts.recent },
  ]
  // 项目分组：先「未归属」，再各项目；当前项目排最前并标「当前」
  const projectNodes: TreeEntry[] = [
    { id: 'unassigned', label: '未归属', icon: 'layers', count: counts.unassigned },
    ...[...projectList]
      .sort((x, y) => (x.id === currentProjectId ? -1 : y.id === currentProjectId ? 1 : 0))
      .map((p): TreeEntry => ({
        id: `proj:${p.id}`,
        label: p.label,
        icon: 'clapperboard',
        count: p.count,
        badge: p.id === currentProjectId ? '当前' : undefined,
      })),
  ]
  const sourceNodes: TreeEntry[] = [
    { id: 'imported', label: '导入素材', icon: 'download', count: counts.imported },
    { id: 'generated', label: '生成结果', icon: 'sparkles', count: counts.generated },
    { id: 'builtin', label: '内置素材', icon: 'box', count: counts.builtin },
  ]
  const smartNodes: TreeEntry[] = [
    { id: 'review:pending', label: '待审核', icon: 'loader-circle', count: counts.pending },
    { id: 'review:needs_review', label: '需复核', icon: 'circle-alert', count: counts.needsReview },
    { id: 'license:unknown', label: '授权未知', icon: 'circle-help', count: counts.licenseUnknown },
    { id: 'license:restricted', label: '限制使用', icon: 'lock-keyhole', count: counts.restricted },
    { id: 'refs:none', label: '未被引用', icon: 'link', count: counts.refsNone },
  ]
  const activeLabel = nodeLabel(node, folders, projects)
  const importFolderId = node.startsWith('folder:') ? node.slice(7) : null
  const importProjectId = node.startsWith('proj:') ? node.slice(5) : null
  const importTarget = importDestination({ folderId: importFolderId, projectId: importProjectId }, folders, projects)
  const scopeHint = importProjectId ? (importProjectId === currentProjectId ? '当前项目素材' : '项目素材') : '全局素材库'
  const initialUnavailable = !page && (loading || loadError)
  const countsState = loading ? 'loading' : loadError ? assets.length ? 'stale' : 'unknown' : 'ready'

  const retryInitial = () => {
    setLoadVersion((v) => v + 1)
    if (folderFailure) retryFolders()
  }

  const allVisibleSelected =
    visible.length > 0 && visible.every((a) => selected.has(a.id))
  const selectedIds = [...selected]
  const selectedRefAssets = assets.filter((a) => selected.has(a.id) && a.refs.length > 0)
  /* 批量删除前先算清楚：选择集里有几项被当前文件夹 / 筛选 / 搜索藏住了（#22） */
  const batch = summarizeBatchSelection(selected, new Set(visible.map((a) => a.id)))
  const batchHidden = batch.hiddenCount > 0

  const closeDock = () => {
    setDockPop(null)
    setDockTagText('')
    if (pickMode) exitPick()
    else setSelected(new Set())
  }

  return (
    <div data-agent-view="" className="mya mya-library mya-v2" data-selecting={pickMode || selected.size > 0 || undefined}>
      <LibraryHeaderTabs active="assets" onSwitch={onSwitchLibrary} onBack={onBack} backLabel={backLabel}
        specialist={<AssetSpecialist label={activeLabel} page={page?.page} busy={busy} loadError={loadError}
          visible={visible} thumbs={thumbs} selected={selected} onSelect={setSelected} onDetail={openDetail} />}
        importAction={initialUnavailable ? undefined : { label: importing ? '导入中…' : '导入素材', disabled: importing,
          title: importTarget ? '导入到 ' + importTarget : undefined, onClick: () => inputRef.current?.click() }} />
      <input ref={inputRef} type="file" multiple hidden disabled={importing} onChange={onPick} />

      <div className="mya-body">
        <div className="mya-main">
          {!initialUnavailable && <AssetsToolbar
            activeLabel={activeLabel}
            scopeHint={scopeHint}
            visibleCount={page?.total ?? 0}
            typeCounts={typeCounts}
            typeFilter={typeFilter}
            setTypeFilter={setTypeFilter}
            sortKey={sortKey}
            setSortKey={setSortKey}
            viewMode={viewMode}
            setViewMode={setViewMode}
            orgOpen={orgOpen}
            toggleOrg={() => setOrgOpen((v) => !v)}
            pickMode={pickMode}
            togglePick={pickMode ? exitPick : enterPick}
            hasFilter={node !== 'all' || typeFilter !== 'all' || !!search.trim()}
            clearFilter={clearFilter}
            countsState={countsState}
            search={search}
            setSearch={setSearch}
            orgSlot={
              orgOpen ? (
                <>
                  <div className="mya-org-backdrop" onClick={() => setOrgOpen(false)} />
                  <div className="mya-org-popover">
                    <AssetsOrgPanel
                      coreNodes={coreNodes}
                      countsState={orgState}
                      onRetry={retryOrg}
                      counts={counts}
                      createNewFolder={createNewFolder}
                      folders={folders}
                      node={node}
                      projectNodes={projectNodes}
                      removeExistingFolder={removeExistingFolder}
                      renameExistingFolder={renameExistingFolder}
                      renderNav={(t) => (
                        <button
                          key={t.id}
                          type="button"
                          className="mya-org-row"
                          data-on={node === t.id || undefined}
                          aria-pressed={node === t.id}
                          onClick={() => {
                            setNode(t.id)
                            setOrgOpen(false)
                          }}
                        >
                          <Icon name={t.icon} />
                          <span className="mya-org-label">{t.label}</span>
                          {t.badge && <i className="mya-org-badge">{t.badge}</i>}
                          <em>{orgState !== 'ready' ? '—' : t.count}</em>
                        </button>
                      )}
                      setNode={setNode}
                      setOrgOpen={setOrgOpen}
                      smartNodes={smartNodes}
                      sourceNodes={sourceNodes}
                      tagList={tagList}
                    />
                  </div>
                </>
              ) : null
            }
          />}
          {!initialUnavailable && folderFailure && <div className="mya-page-warning" role="alert">
            <Icon name="circle-alert" />文件夹暂时无法读取
            <Button type="button" variant="ghost" size="sm" onClick={retryFolders}>重新读取</Button>
          </div>}
          {importState && <AssetImportStatus state={importState} importing={importing} folders={folders} projects={projects} onRetry={retryImport} onDismiss={dismissImport} />}
          {(pop || (dockPop && dockPop !== 'delete')) && (
            <div
              className="mya-popshade"
              onClick={() => {
                setPop(null)
                setDockPop(null)
              }}
            />
          )}

          <div data-agent-strip="" />
          <AssetCanvas
            addToPending={addToPending}
            page={page}
            onPage={goToPage}
            storageKey={storageKey}
            position={JSON.stringify([snapshot?.query, viewMode])}
            busy={busy}
            clearFilter={clearFilter}
            detailId={detailId}
            hoveredVideo={hoveredVideo}
            inputRef={inputRef}
            legacyPending={legacyPending}
            loadError={loadError}
            loading={loading}
            migrating={migrating}
            migration={migration}
            migrationDone={migrationDone}
            node={node}
            scopeLabel={activeLabel}
            search={search}
            onShowAll={() => setNode('all')}
            onGridKeys={onGridKeys}
            openDetail={openDetail}
            pending={pending}
            pickMode={pickMode}
            runMigration={runMigration}
            selected={selected}
            setHoveredVideo={setHoveredVideo}
            setLoadVersion={setLoadVersion}
            onRetryInitial={retryInitial}
            sortKey={sortKey}
            thumbs={thumbs}
            toggleFav={toggleFav}
            toggleSelect={toggleSelect}
            typeFilter={typeFilter}
            viewMode={viewMode}
            visible={visible}
          />
        </div>

        {detail && (
          <AssetInspector
            key={detail.id}
            addToPending={addToPending}
            applyPatch={applyPatch}
            copyPath={copyPath}
            detail={detail}
            doDelete={doDelete}
            doRename={doRename}
            folders={folders}
            moveToFolder={moveToFolder}
            projects={projects}
            moveToProject={moveToProject}
            pending={pending}
            sendToReference={sendToReference}
            setDetailId={(value) => { setDetailId(value); setTagText('') }}
            setTagText={setTagText}
            tagText={tagText}
            thumbs={thumbs}
            toggleFav={toggleFav}
          />
        )}
      </div>

      {/* 底部统一浮动操作坞：选择素材模式与多选批量操作合一，不顶开画布 */}
      {(pickMode || selected.size > 0) && (
        <div className="mya-pickbar" role="region" aria-label="已选素材操作">
          <span className="mya-pickbar-n">
            {selected.size > 0 ? `已选 ${selected.size} 项` : '点击卡片选择素材'}
          </span>
          <button
            type="button"
            className="mya-pickbar-all"
            disabled={!visible.length || busy || loadError}
            onClick={() => setSelected(previous => {
              const next = new Set(previous)
              for (const item of visible) {
                if (allVisibleSelected) next.delete(item.id)
                else next.add(item.id)
              }
              return next
            })}
          >
            {allVisibleSelected ? '取消本页全选' : '全选本页 (' + visible.length + ')'}
          </button>

          {selected.size > 0 && (
            <>
              <span className="mya-pickbar-sep" />
              <div className="mya-dock-wrap">
                <button
                  type="button"
                  data-on={dockPop === 'folder' || undefined}
                  onClick={() => setDockPop(dockPop === 'folder' ? null : 'folder')}
                >
                  <Icon name="folder-open" />
                  <span>移至文件夹</span>
                  <Icon name="chevron-up" />
                </button>
                {dockPop === 'folder' && (
                  <div className="mya-dock-pop" role="group" aria-label="选择目标文件夹">
                    <button
                      type="button"
                      className="mya-poprow"
                      onClick={() => {
                        moveToFolder(selectedIds, null)
                        setDockPop(null)
                      }}
                    >
                      <Icon name="layers" />
                      <span>未分类</span>
                    </button>
                    {folders.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className="mya-poprow"
                        onClick={() => {
                          moveToFolder(selectedIds, f.id, f.name)
                          setDockPop(null)
                        }}
                      >
                        <Icon name="folder-open" />
                        <span>{f.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="mya-dock-wrap">
                <button
                  type="button"
                  data-on={dockPop === 'project' || undefined}
                  onClick={() => setDockPop(dockPop === 'project' ? null : 'project')}
                >
                  <Icon name="clapperboard" />
                  <span>移至项目</span>
                  <Icon name="chevron-up" />
                </button>
                {dockPop === 'project' && (
                  <div className="mya-dock-pop" role="group" aria-label="选择目标项目">
                    <button
                      type="button"
                      className="mya-poprow"
                      onClick={() => {
                        moveToProject(selectedIds, null)
                        setDockPop(null)
                      }}
                    >
                      <Icon name="layers" />
                      <span>未归属</span>
                    </button>
                    {projects.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="mya-poprow"
                        onClick={() => {
                          moveToProject(selectedIds, p.id, p.name)
                          setDockPop(null)
                        }}
                      >
                        <Icon name="clapperboard" />
                        <span>{p.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="mya-dock-wrap">
                <button
                  type="button"
                  data-on={dockPop === 'tag' || undefined}
                  onClick={() => setDockPop(dockPop === 'tag' ? null : 'tag')}
                >
                  <Icon name="plus" />
                  <span>标签</span>
                </button>
                {dockPop === 'tag' && (
                  <div className="mya-dock-pop mya-dock-tag-pop">
                    <input
                      value={dockTagText}
                      autoFocus
                      placeholder="输入标签，回车添加"
                      aria-label="批量添加标签"
                      onChange={(e) => setDockTagText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && dockTagText.trim()) {
                          batchAddTag(selectedIds, dockTagText)
                          setDockTagText('')
                          setDockPop(null)
                        }
                        if (e.key === 'Escape') setDockPop(null)
                      }}
                    />
                    <button
                      type="button"
                      className="mya-primary"
                      disabled={!dockTagText.trim()}
                      onClick={() => {
                        batchAddTag(selectedIds, dockTagText)
                        setDockTagText('')
                        setDockPop(null)
                      }}
                    >
                      添加
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  batchAddTag(selectedIds, '★')
                }}
              >
                <Icon name="star" />
                <span>收藏</span>
              </button>
              <button type="button" onClick={() => exportList(selectedIds)}>
                <Icon name="download" />
                <span>导出清单</span>
              </button>

              <Dialog open={dockPop === 'delete'} onOpenChange={open => setDockPop(open ? 'delete' : null)}>
                <DialogTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="mya-danger" disabled={busy || loadError}>
                    <Icon name="trash-2" /><span>删除</span>
                  </Button>
                </DialogTrigger>
                <DialogContent className="mya-dock-del-pop" showCloseButton={false}>
                  <DialogTitle>永久删除 {batch.total} 项素材？</DialogTitle>
                  <DialogDescription>
                    {batchHidden && <span className="mya-dock-del-hidden">
                      已选 {batch.total} 项（其中 {batch.hiddenCount} 项不在当前页或已被筛选隐藏）。
                    </span>}
                    {selectedRefAssets.length > 0 && <span>仍被引用的 {selectedRefAssets.length} 项会保留，包括「{selectedRefAssets[0].name}」。</span>}
                    删除后无法恢复。
                  </DialogDescription>
                  <div className="mya-dock-del-acts">
                    <Button type="button" variant="ghost" onClick={() => setDockPop(null)}>取消</Button>
                    {batchHidden && batch.visibleCount > 0 && (
                      <Button type="button" variant="outline" onClick={() => {
                        setDockPop(null)
                        doDelete(batch.visibleSelected, true)
                      }}>仅删除本页的 {batch.visibleCount} 项</Button>
                    )}
                    <Button type="button" variant="destructive" onClick={() => {
                      setDockPop(null)
                      doDelete(selectedIds, true)
                    }}>
                      {batchHidden ? `确认删除全部 ${batch.total} 项` : '确认删除'}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </>
          )}

          <span className="mya-pickbar-sep" />
          <button type="button" onClick={closeDock}>
            取消
          </button>
          <button
            type="button"
            className="mya-primary"
            disabled={selected.size === 0}
            onClick={() => {
              if (pickMode) {
                confirmPick()
              } else {
                addToPending(selectedIds)
                // 保留未加入项，避免达到上限时把选择一并清空。

              }
              setDockPop(null)
            }}
          >
            <Icon name="square-check" />
            <span>加入待发送{selected.size > 0 ? `（${selected.size}）` : ''}</span>
          </button>
        </div>
      )}
    </div>
  )
}
