import { DeleteDialog } from '@/shared/components/fm/DeleteDialog'
import '@/features/assets/styles/myassets/page-chrome.css'
import { useRef, useState } from 'react'
import { type MyAsset } from '@/features/assets/model/myAssets'
import { Icon } from '@/features/assets/components/AssetIcon'
import { useAssetNavigation } from './hooks/useAssetNavigation'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { AssetInspector } from '@/features/assets/components/AssetInspector'
import { AssetCanvas } from '@/features/assets/components/AssetCanvas'
import { AssetsToolbar } from '@/features/assets/components/AssetsToolbar'
import './styles/myassets/library.css'
import './styles/myassets/library-polish.css'
import { LibraryHeaderTabs } from '@/features/library/LibraryHeaderTabs'
import type { ViewId } from '@/shared/navigation/views'
import { type ProjectOption, type TreeEntry, nodeLabel } from '@/features/assets/model/assetTree'
import { planAssetDeletion, useAssetActions } from '@/features/assets/hooks/useAssetActions'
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
  /* 对齐原型 shots/library.png：分类收进顶栏范围下拉弹层，默认不常驻占左栏宽度 */
  const [orgOpen, setOrgOpen] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [detailId, setDetailId] = useState<string | null>(null)
  const [hoveredVideo, setHoveredVideo] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<MyAsset | null>(null)
  const [tagText, setTagText] = useState('')
  const [dockPop, setDockPop] = useState<'actions' | 'delete' | null>(null)
  const [dockTagText, setDockTagText] = useState('')

  const { assets, setAssets, folders, setFolders, folderFailure, retryFolders, legacyPending, setLegacyPending,
    migration, setMigration, loadVersion, setLoadVersion, snapshot, busy, changingQuery, loading, loadError, visible } =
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

  useAssetEscape({ orgOpen, setOrgOpen, detailId, dockPop, setDockPop, setDetailId, setPickMode, setRenaming, setSelected })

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
  const countsState = changingQuery ? loadError ? 'unknown' : 'loading' : loading ? 'loading' : loadError ? assets.length ? 'stale' : 'unknown' : 'ready'

  const retryInitial = () => {
    setLoadVersion((v) => v + 1)
    if (folderFailure) retryFolders()
  }

  const allVisibleSelected =
    visible.length > 0 && visible.every((a) => selected.has(a.id))
  const selectedIds = [...selected]
  const deleteTrigger = useRef<HTMLButtonElement>(null)
  const batch = planAssetDeletion(selected, new Set(visible.map(a => a.id)), assets)
  const batchHidden = batch.hiddenCount > 0

  const addBatchTag = () => {
    if (!dockTagText.trim()) return
    batchAddTag(selectedIds, dockTagText.trim())
    setDockTagText('')
    setDockPop(null)
  }

  const closeDock = () => {
    setDockPop(null)
    setDockTagText('')
    if (pickMode) exitPick()
    else setSelected(new Set())
  }

  return (
    <div className="mya mya-library mya-v2" data-selecting={pickMode || selected.size > 0 || undefined}>
      <LibraryHeaderTabs active="assets" onSwitch={onSwitchLibrary} onBack={onBack} backLabel={backLabel}
        importAction={initialUnavailable || page?.libraryTotal === 0 ? undefined : { label: importing ? '导入中…' : undefined, disabled: importing,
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
            hasFilter={node !== 'all' || typeFilter !== 'all'}
            clearFilter={() => { setNode('all'); setTypeFilter('all') }}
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
                        <Button variant="ghost" size="sm"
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
                        </Button>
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
          <AssetCanvas
            addToPending={addToPending}
            page={changingQuery ? undefined : page}
            onPage={goToPage}
            storageKey={storageKey}
            position={JSON.stringify([snapshot?.query, viewMode])}
            busy={busy}
            clearFilter={search.trim() ? () => setSearch('') : clearFilter}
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

        {detail && !changingQuery && (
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
          <span className="mya-pickbar-n" aria-live="polite">
            <span>{selected.size > 0 ? `已选 ${selected.size} 项` : '点击卡片选择素材'}</span>
            {batchHidden && <small>其中 {batch.hiddenCount} 项不在本页</small>}
          </span>
          <Button variant="ghost" size="sm"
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
          </Button>

          {selected.size > 0 && !changingQuery && (
            <>
              <span className="mya-pickbar-sep" />
              <Popover modal open={dockPop === 'actions'} onOpenChange={open => setDockPop(open ? 'actions' : null)}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="sm" type="button" disabled={busy || loadError}>
                    <Icon name="folder" />整理
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="lib-popover mya-batch-menu" aria-label="整理已选素材" side="top" collisionPadding={12}
                  sideOffset={12} onEscapeKeyDown={event => {
                    if (event.isComposing || event.keyCode === 229) event.preventDefault()
                  }}>
                  <strong>整理已选的 {selected.size} 项素材</strong>
                  {batchHidden && <span>包含 {batch.hiddenCount} 项不在本页的素材</span>}
                  <MenuSelect label="" ariaLabel="移至文件夹" placeholder="移至文件夹" value="" field
                    options={[{ value: 'none', label: '未分类' }, ...folders.map(f => ({ value: f.id, label: f.name }))]}
                    onChange={id => {
                      const folder = folders.find(f => f.id === id)
                      moveToFolder(selectedIds, folder?.id ?? null, folder?.name)
                      setDockPop(null)
                    }} />
                  <MenuSelect label="" ariaLabel="移至项目" placeholder="移至项目" value="" field
                    options={[{ value: 'none', label: '未归属' }, ...projects.map(p => ({ value: p.id, label: p.name }))]}
                    onChange={id => {
                      const project = projects.find(p => p.id === id)
                      moveToProject(selectedIds, project?.id ?? null, project?.name)
                      setDockPop(null)
                    }} />
                  <div>
                    <Input value={dockTagText} placeholder="输入标签" aria-label="批量添加标签"
                      onChange={e => setDockTagText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) addBatchTag()
                      }} />
                    <Button variant="outline" size="sm" type="button" disabled={!dockTagText.trim()} onClick={addBatchTag}>添加</Button>
                  </div>
                  <div>
                    <Button type="button" variant="ghost" size="sm" onClick={() => {
                      batchAddTag(selectedIds, '★')
                      setDockPop(null)
                    }}><Icon name="star" />收藏</Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => {
                      exportList(selectedIds)
                      setDockPop(null)
                    }}><Icon name="download" />导出清单</Button>
                  </div>
                </PopoverContent>
              </Popover>
              <Button
                ref={deleteTrigger}
                type="button"
                variant="ghost"
                size="sm"
                className="mya-danger"
                disabled={busy || loadError}
                onClick={() => setDockPop('delete')}
              >
                <Icon name="trash-2" /><span>删除</span>
              </Button>
              {dockPop === 'delete' && (
                <DeleteDialog
                  title={batch.all.length ? `永久删除 ${batch.all.length} 项素材？` : '没有可删除的素材'}
                  returnFocus={deleteTrigger}
                  onClose={() => setDockPop(null)}
                  subset={batchHidden && batch.onPage.length > 0 && batch.onPage.length < batch.all.length ? {
                    label: `仅删除本页的 ${batch.onPage.length} 项`,
                    run: () => doDelete(batch.onPage),
                  } : undefined}
                  confirm={batch.all.length ? {
                    label: batchHidden && batch.all.length === batch.total ? `确认删除全部 ${batch.total} 项` : `确认删除 ${batch.all.length} 项`,
                    run: () => doDelete(batch.all),
                  } : undefined}
                >
                  <p><strong>已选 {batch.total} 项{batchHidden && `（其中 ${batch.hiddenCount} 项不在当前页或已被筛选隐藏）`}。</strong></p>
                  {batch.referenced.length > 0 && (
                    <p>「{batch.referenced[0].name}」{batch.referenced.length > 1 && `等 ${batch.referenced.length} 项`}仍被引用，将保留在素材库中。</p>
                  )}
                  {batch.unknown > 0 && <p>另有 {batch.unknown} 项状态未知，本次不会删除。</p>}
                  {batch.all.length > 0 && <p>删除后无法恢复。</p>}
                </DeleteDialog>
              )}
            </>
          )}

          <span className="mya-pickbar-sep" />
          <Button size="sm" variant="ghost" type="button" onClick={closeDock}>
            取消
          </Button>
          <Button size="sm"
            type="button"
            className="mya-primary"
            disabled={selected.size === 0 || changingQuery}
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
          </Button>
        </div>
      )}
    </div>
  )
}
