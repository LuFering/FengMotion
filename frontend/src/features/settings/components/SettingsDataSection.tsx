import { DiskRows, StorageDirectories } from './DesktopSettings'
import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import { Row, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { assetStats, formatBytes } from '@/features/assets/services/assetApiService'
import { THEMES } from '@/features/settings/model/settingsOptions'
import { Button } from '@/shared/ui/button'
import {
  DEFAULT_SETTINGS,
  downloadSettingsBundle,
  normalizeSettings,
  readSettingsBundle,
  type Settings,
} from '@/features/settings/model/settings-model'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'

export interface SettingsDataSectionProps {
  notice: string
  onChange: (next: Settings) => void
  setNotice: React.Dispatch<React.SetStateAction<string>>
  settings: Settings
}

type AssetStats = Awaited<ReturnType<typeof assetStats>>

function storageHint(stats: AssetStats | null) {
  if (!stats) return undefined
  if (stats.files === null) return '当前服务未提供原文件大小'
  return `原文件 ${stats.files} 个 · 共享文件只计一次，不含缩略图和缓存`
}

/** 数据与存储分区：真实本机占用、偏好导入/导出及恢复默认。 */
export function SettingsDataSection({
  notice,
  onChange,
  setNotice,
  settings,
}: SettingsDataSectionProps) {
  const [attempt, setAttempt] = useState(0)
  const [stats, setStats] = useState<AssetStats | null>(null)
  const [statsFailed, setStatsFailed] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [preview, setPreview] = useState<{ name: string; data: Settings } | null>(null)
  const [reading, setReading] = useState(false)
  const [receipt, setReceipt] = useState<{ text: string; failed?: boolean } | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const importBtnRef = useRef<HTMLButtonElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void assetStats(controller.signal).then((result) => {
      if (!controller.signal.aborted) setStats(result)
    }).catch(() => {
      if (!controller.signal.aborted) setStatsFailed(true)
    })
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    if (preview) previewRef.current?.focus()
  }, [preview])

  const onRetryStats = () => {
    setStatsFailed(false)
    setAttempt((n) => n + 1)
  }

  const onPickPresetFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPreview(null)
    setReading(true)
    setReceipt(null)
    try {
      setPreview({ name: file.name, data: readSettingsBundle(await file.text()) })
    } catch (error) {
      setReceipt({ text: errorMessage(error, '无法读取偏好文件'), failed: true })
    } finally {
      setReading(false)
    }
  }

  const cancelPreview = () => {
    setPreview(null)
    importBtnRef.current?.focus()
  }

  const confirmImport = () => {
    if (!preview) return
    const { data, name } = preview
    setHarnessSelection({
      harness: data.harness,
      model: data.model,
      reasoningEffort: data.reasoningEffort || undefined,
    })
    onChange(data)
    setConfirmReset(false)
    setNotice('')
    setReceipt({ text: `已导入偏好 ${name}` })
    cancelPreview()
  }

  return (
    <section className="set-sec">
      <StorageDirectories />
      <SettingsGroup title="本机占用">
        <DiskRows />
        <Row label="素材库" hint={storageHint(stats)}>
          {stats ? (
            <span className="num" role="status">
              {stats.count} 项{stats.bytes !== null && <> · {formatBytes(stats.bytes)}</>}
            </span>
          ) : statsFailed ? (
            <span className="fm-hint set-stats-failed" data-tone="error" role="alert">
              <UiIcon icon={SemIcons.error} size="sm" />
              读取失败
              <Button variant="ghost" size="sm" onClick={onRetryStats}>重试</Button>
            </span>
          ) : (
            <span className="num">读取中…</span>
          )}
        </Row>
      </SettingsGroup>

      <SettingsGroup title="偏好备份">
        <Row label="导出偏好" hint="导出包含界面、对话与引擎偏好，不含密钥、项目或素材">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              try {
                setReceipt({ text: `已导出 ${downloadSettingsBundle(settings)}` })
              } catch {
                setReceipt({ text: '导出失败，请重试。', failed: true })
              }
            }}
          >
            导出…
          </Button>
        </Row>
        <Row label="导入偏好" hint="先预览摘要，确认后再替换本机偏好">
          <Button
            ref={importBtnRef}
            variant="outline"
            size="sm"
            disabled={reading}
            onClick={() => importInputRef.current?.click()}
          >
            {reading ? '读取中…' : preview ? '重新选择…' : '导入…'}
          </Button>
          <input ref={importInputRef} type="file" accept="application/json,.json" hidden onChange={onPickPresetFile} />
        </Row>
        {preview && (
          <div
            className="set-backup-preview"
            ref={previewRef}
            role="group"
            aria-label="偏好导入预览"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                event.stopPropagation()
                cancelPreview()
              }
            }}
          >
            <b><UiIcon icon={SemIcons.database} size="sm" />{preview.name}</b>
            <dl>
              <dt>主题</dt><dd>{THEMES.find((t) => t.id === preview.data.theme)?.label}</dd>
              <dt>默认模型</dt><dd>{preview.data.model || '引擎默认'}</dd>
            </dl>
            <p>确认后将替换当前设备的全局偏好，项目与素材不受影响。</p>
            <div className="set-backup-actions">
              <Button variant="ghost" size="sm" onClick={cancelPreview}>取消</Button>
              <Button size="sm" onClick={confirmImport}>确认导入</Button>
            </div>
          </div>
        )}
        {receipt && (
          <NoticeBanner
            tone={receipt.failed ? 'error' : 'info'}
            title={receipt.text}
            dismiss={{ label: '关闭提示', onClick: () => setReceipt(null) }}
          />
        )}
      </SettingsGroup>

      <SettingsGroup title="重置">
        <Row label="恢复默认偏好" hint="重置主题、字号、输入方式与默认引擎，不影响项目与素材">
          {!confirmReset
            ? <Button variant="outline" size="sm" onClick={() => { setConfirmReset(true) }}>恢复默认…</Button>
            : <Button variant="outline" size="sm" onClick={() => setConfirmReset(false)}>取消</Button>}
        </Row>
        {confirmReset && (
          <div className="set-hint set-confirm" role="alertdialog" aria-label="确认恢复默认偏好">
            <p>界面、对话与默认引擎设置将回到初始值，桌面目录、凭据、项目和素材不受影响。</p>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const next = normalizeSettings({ ...DEFAULT_SETTINGS })
                setHarnessSelection({ harness: next.harness, model: next.model, reasoningEffort: undefined })
                onChange(next)
                setConfirmReset(false)
                setNotice('设置已恢复默认')
              }}
            >
              确认恢复默认
            </Button>
          </div>
        )}
      </SettingsGroup>

      {notice && (
        <NoticeBanner
          className="set-notice"
          tone={/失败/.test(notice) ? 'error' : 'info'}
          title={notice}
          dismiss={{ label: '关闭提示', onClick: () => setNotice('') }}
        />
      )}
    </section>
  )
}
