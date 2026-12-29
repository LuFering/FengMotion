import { useLayoutEffect, useRef } from 'react'
import { LibraryAgent } from '@/features/bots/components/LibraryAgent'
import { assetReview, selectReviewed } from '../model/assetReview'
import type { MyAsset } from '../model/myAssets'

interface Props {
  label: string
  page?: number
  busy: boolean
  loadError: boolean
  visible: MyAsset[]
  selected: Set<string>
  onSelect: (ids: Set<string>) => void
  onDetail: (item: MyAsset) => void
}

export function AssetSpecialist({ page, label, busy, loadError, visible, selected, onSelect, onDetail }: Props) {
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
    const detail = '只调整本页选择，不改动素材。' + (hidden ? '保留本页外已选的 ' + hidden + ' 项。' : '')
    const demo = items.some(item => item.demo) ? '含演示素材。' : ''
    return {
      summary: demo + (groups.length ? detail : '未发现重复指纹、授权限制、待处理的审核或缺失标签。'),
      findings: groups.map(({ reason, matches }) => {
        const first = matches[0]
        const alreadySelected = !!selected.size && items.length === matches.length
        const count = matches.length + ' 项'
        const next = selectReviewed(visible, selected, matches)
        return {
          label: reason + ' · ' + count,
          note: matches.length > 1 ? first.name + ' 等' : first.name,
          action: alreadySelected
            ? { label: '查看', title: '查看' + reason + '的素材', target: first.name, detail: '打开第一项的素材详情。', run: () => onDetail(first) }
            : {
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
