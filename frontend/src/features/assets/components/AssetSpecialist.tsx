import { useLayoutEffect, useRef } from 'react'
import { LibraryAgent } from '@/features/bots/components/LibraryAgent'
import { assetReview, selectReviewed } from '../model/assetReview'
import { LICENSE_LABEL, MEDIA_LABEL, REVIEW_LABEL, type MyAsset } from '../model/myAssets'

interface Props {
  label: string
  page?: number
  busy: boolean
  loadError: boolean
  visible: MyAsset[]
  thumbs: Record<string, string>
  selected: Set<string>
  onSelect: (ids: Set<string>) => void
  onDetail: (item: MyAsset) => void
}

export function AssetSpecialist({ page, label, busy, loadError, visible, thumbs, selected, onSelect, onDetail }: Props) {
  const current = useRef<{ visible: MyAsset[]; selected: Set<string> } | undefined>(undefined)
  useLayoutEffect(() => {
    current.current = { visible, selected }
    return () => { current.current = undefined }
  }, [visible, selected])
  const items = selected.size ? visible.filter(item => selected.has(item.id)) : visible
  const hidden = selected.size ? selected.size - items.length : 0
  const target = page ? [label, '第 ' + page + ' 页', (selected.size ? '已选 ' : '') + items.length + ' 项'].join(' · ') : '我的素材'
  const unavailable = busy ? '正在读取素材…' : loadError ? '素材读取失败，请先重试。'
    : items.length ? undefined : hidden ? '已选素材都在其他页面或被筛选隐藏。' : '当前页没有素材。导入素材或更换筛选条件后再检查。'
  return <LibraryAgent domain="assets" target={target} scope={[visible, selected]} unavailable={unavailable} inspect={() => {
    const groups = assetReview(items)
    const missing = items.filter(item => !item.contentHash?.trim()).length
    const coverage = missing ? missing + ' 项没有内容指纹，未参与查重。' : ''
    const detail = '只调整本页选择，不改动素材。' + (hidden ? '保留本页外已选的 ' + hidden + ' 项。' : '')
    const demo = items.some(item => item.demo) ? '含演示素材。' : ''
    return {
      summary: demo + coverage + (groups.length ? detail : '已检查的项目中没有待整理项。'),
      findings: groups.map(({ reason, matches }) => {
        const alreadySelected = !!selected.size && items.length === matches.length
        const count = matches.length + ' 项'
        const next = selectReviewed(visible, selected, matches)
        return {
          label: reason + ' · ' + count,
          note: alreadySelected ? '本页已选中这组素材' : undefined,
          objects: matches.map(item => ({
            id: item.id, label: item.name,
            visual: thumbs[item.id] && <img alt="" loading="lazy" src={thumbs[item.id]} onError={e => { e.currentTarget.hidden = true }} />,
            note: [MEDIA_LABEL[item.mediaType], LICENSE_LABEL[item.licenseStatus], REVIEW_LABEL[item.reviewStatus],
              '引用 ' + item.refs.length].join(' · '),
            action: { label: '查看', title: '查看' + reason + '的素材「' + item.name + '」', target: item.name,
              detail: '打开素材详情，保留当前选择。', run: () => onDetail(item) },
          })),
          action: alreadySelected ? undefined : {
            label: '选出', title: '选出' + reason + '的 ' + count + '素材', detail, run: () => onSelect(next),
            undo: () => {
              if (current.current?.selected !== next || current.current.visible !== visible) {
                throw new Error('本页素材或选择已变化，无法还原之前的选择。')
              }
              onSelect(selected)
            },
          },
        }
      }),
    }
  }} />
}
