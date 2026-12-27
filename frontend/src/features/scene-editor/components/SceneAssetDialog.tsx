import { useRef } from 'react'
import type * as React from 'react'
import { DialogTitle, InlineDialog } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { importFiles, listAssets } from '@/features/assets/services/assetApiService'
import type { MyAsset } from '@/features/assets/model/myAssets'
import type { LayerKind } from '@/features/scene-editor/model/types'

export interface SceneAssetDialogProps {
  assetSearch: string
  expectedKind: LayerKind | undefined
  filteredAssets: MyAsset[]
  input: React.RefObject<HTMLInputElement | null>
  pickAsset: (asset: MyAsset) => Promise<void>
  setAssetPicker: React.Dispatch<React.SetStateAction<boolean>>
  setAssetSearch: React.Dispatch<React.SetStateAction<string>>
  setAssets: React.Dispatch<React.SetStateAction<MyAsset[]>>
  setMessage: React.Dispatch<React.SetStateAction<string>>
}

/** 场景编辑器的素材选择对话框：按图层所需类型搜索素材库文件并绑定，也可导入本机文件后直接选用。 */
export function SceneAssetDialog({ assetSearch, expectedKind, filteredAssets, input, pickAsset, setAssetPicker, setAssetSearch, setAssets, setMessage }: SceneAssetDialogProps) {
  const search = useRef<HTMLInputElement>(null)
  return (
    <InlineDialog className="se-asset-dialog" initialFocus={search} onDismiss={() => setAssetPicker(false)}>
      <header>
        <div>
          <DialogTitle>
            选择{expectedKind === 'image' ? '图片' : expectedKind === 'video' ? '视频' : '声音'}素材
          </DialogTitle>
          <p>绑定素材库文件，支持本机持久化。</p>
        </div>
        <Button variant="ghost" size="icon-sm"
          type="button"
          className="se-icon"
          aria-label="关闭素材选择"
          onClick={() => setAssetPicker(false)}
        >
          <UiIcon icon={SemIcons.close} size="md" />
        </Button>
      </header>
      <div className="se-asset-search">
        <Input ref={search}
          aria-label="搜索编辑素材"
          placeholder="搜索文件名"
          value={assetSearch}
          onChange={(e) => setAssetSearch(e.target.value)}
        />
        <Button variant="outline" type="button" className="se-action" onClick={() => input.current?.click()}>
          <UiIcon icon={SemIcons.upload} size="sm" />
          导入文件
        </Button>
        <input
          ref={input}
          hidden
          type="file"
          accept={`${expectedKind}/*`}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            if (files.length)
              void importFiles(files, () => {})
                .then(async (outcome) => {
                  setAssets(await listAssets())
                  if (outcome.created[0]) await pickAsset(outcome.created[0])
                  else if (outcome.failed[0]) setMessage(outcome.failed[0].error)
                })
                .catch((err) => setMessage(String(err)))
            e.target.value = ''
          }}
        />
      </div>
      <div className="se-assets">
        {filteredAssets.length ? (
          filteredAssets.slice(0, 80).map((asset) => (
            <Button variant="ghost" className="h-auto" key={asset.id} type="button" onClick={() => void pickAsset(asset)}>
              {asset.mediaType === 'image' && asset.sourceType === 'builtin' ? (
                <img src={asset.filePath} alt="" />
              ) : asset.mediaType === 'video' ? (
                <UiIcon icon={SemIcons.film} size="xl" />
              ) : asset.mediaType === 'audio' ? (
                <UiIcon icon={SemIcons.audio} size="xl" />
              ) : (
                <UiIcon icon={SemIcons.imagePlus} size="xl" />
              )}
              <span>{asset.name}</span>
              <small>
                {asset.width && asset.height
                  ? `${asset.width} × ${asset.height}`
                  : asset.duration
                    ? `${asset.duration.toFixed(1)}s`
                    : asset.sourceType === 'imported'
                      ? '本机文件'
                      : '素材文件'}
              </small>
            </Button>
          ))
        ) : (
          <p>还没有匹配的文件，可以导入自己的素材。</p>
        )}
      </div>
    </InlineDialog>
  )
}
