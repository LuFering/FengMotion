import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import { Row, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { assetStats, formatBytes } from '@/features/assets/services/assetApiService'
import { hasLegacyData } from '@/features/assets/services/assetIndexedDb'
import { settingsBytes, THEMES } from '@/features/settings/model/settingsOptions'
import { Button } from '@/shared/ui/button'
import {
  DEFAULT_SETTINGS,
  clearDraftCaches,
  downloadSettingsBundle,
  normalizeSettings,
  readSettingsBundle,
  resetWorkbenchLayoutCaches,
  type Settings,
  type ThemeId,
} from '@/features/settings/model/settings-model'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'

export interface SettingsDataSectionProps {
  confirmWipe: boolean
  notice: string
  onChange: (next: Settings) => void
  onThemeChange: (theme: ThemeId) => void
  onWipeLibrary: () => Promise<void>
  setConfirmWipe: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  settings: Settings
}

type AssetStats = Awaited<ReturnType<typeof assetStats>>

function storageHint(stats: AssetStats | null) {
  if (!stats) return undefined
  if (stats.files === null) return '当前服务未提供原文件大小'
  return `原文件 ${stats.files} 个 · 共享文件只计一次，不含缩略图和缓存`
}

/** 数据与存储分区：真实本机占用、创作预设导入/导出、草稿与布局缓存清理、条件显示的旧索引清理及恢复默认。 */
export function SettingsDataSection({
  confirmWipe,
  notice,
  onChange,
  onThemeChange,
  onWipeLibrary,
  setConfirmWipe,
  setNotice,
  settings,
}: SettingsDataSectionProps) {
  const [attempt, setAttempt] = useState(0)
  const [stats, setStats] = useState<AssetStats | null>(null)
  const [statsFailed, setStatsFailed] = useState(false)
  const [legacyPresent, setLegacyPresent] = useState(false)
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
    let alive = true
    void hasLegacyData().then((exists) => {
      if (alive) setLegacyPresent(exists)
    }).catch(() => {
      if (alive) setLegacyPresent(false)
    })
    return () => { alive = false }
  }, [notice])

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
      setReceipt({ text: errorMessage(error, '无法读取预设文件'), failed: true })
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
    onThemeChange(data.theme)
    setConfirmReset(false)
    setConfirmWipe(false)
    setNotice('')
    setReceipt({ text: `已导入预设 ${name}` })
    cancelPreview()
  }

  return (
    <section className="set-sec">
      <SettingsGroup title="本机占用">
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
        <Row label="创作预设与界面偏好" hint="仅存本机，不上传">
          <span className="num">约 {settingsBytes()} KB</span>
        </Row>
      </SettingsGroup>

      <SettingsGroup title="预设同步与迁移">
        <Row label="导出预设配置" hint="导出外观、创作规格预设、导演风格与引擎偏好（不含素材文件）">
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
        <Row label="导入预设配置" hint="先预览摘要，确认后再替换本机偏好">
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
            aria-label="预设导入预览"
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
              <dt>默认规格</dt><dd className="num">{preview.data.aspectRatio} · {preview.data.targetDuration}s · {preview.data.fps}fps · {preview.data.resolution.toUpperCase()}</dd>
              <dt>默认模型</dt><dd>{preview.data.model}</dd>
              <dt>导演风格</dt><dd>{preview.data.directorPrompt.trim() ? '包含自定义风格说明' : '未设置'}</dd>
            </dl>
            <p>确认后将替换当前设备的界面偏好与创作预设，项目与素材不受影响。</p>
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

      <SettingsGroup title="缓存与重置">
        <Row label="清理未发送的对话草稿" hint="清除浏览器中残留的临时草稿缓存，不影响已发送的历史消息">
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                const count = await clearDraftCaches()
                setNotice(count > 0 ? `已清理 ${count} 条未发送草稿缓存` : '当前没有残留的草稿缓存')
              } catch {
                setNotice('草稿或批注截图未能完全清理，请稍后重试。')
              }
            }}
          >
            清理
          </Button>
        </Row>
        <Row label="重置工作台面板尺寸" hint="恢复拖拽过的对话栏宽度、时间线高度与轨道折叠记忆">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const count = resetWorkbenchLayoutCaches()
              setNotice(count > 0 ? '已重置工作台面板尺寸记忆，下次进入工作台生效' : '工作台面板尺寸已是默认状态')
            }}
          >
            重置
          </Button>
        </Row>

        {legacyPresent && (
          <>
            <Row
              label="清理旧版浏览器素材索引"
              hint="检测到旧版本遗留的浏览器 IndexedDB 数据；清理不会影响当前素材库文件。"
            >
              {!confirmWipe
                ? <Button variant="outline" size="sm" onClick={() => { setConfirmReset(false); setConfirmWipe(true) }}>清理…</Button>
                : <Button variant="outline" size="sm" onClick={() => setConfirmWipe(false)}>取消</Button>}
            </Row>
            {confirmWipe && (
              <div className="set-hint set-confirm" role="alertdialog" aria-label="确认清理旧素材索引">
                <p>这一步仅删除浏览器里的旧版素材缓存，<b>不影响当前素材库与项目文件</b>，但未迁移的旧数据删除后不可恢复。</p>
                <Button variant="destructive" size="sm" onClick={onWipeLibrary}>
                  确认清理旧索引
                </Button>
              </div>
            )}
          </>
        )}

        <Row label="恢复默认设置" hint="重置主题、字号、创作预设、导演风格、输入方式与默认引擎，不影响项目与素材">
          {!confirmReset
            ? <Button variant="outline" size="sm" onClick={() => { setConfirmWipe(false); setConfirmReset(true) }}>恢复默认…</Button>
            : <Button variant="outline" size="sm" onClick={() => setConfirmReset(false)}>取消</Button>}
        </Row>
        {confirmReset && (
          <div className="set-hint set-confirm" role="alertdialog" aria-label="确认恢复默认设置">
            <p>所有界面偏好、创作规格预设与默认引擎设置将回到初始值，你的项目、工作流与素材库不受影响。</p>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const next = normalizeSettings({ ...DEFAULT_SETTINGS })
                setHarnessSelection({ harness: next.harness, model: next.model, reasoningEffort: undefined })
                onChange(next)
                onThemeChange(next.theme)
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
