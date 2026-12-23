import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import { Row, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { assetStats, formatBytes } from '@/features/assets/services/assetApiService'
import { settingsBytes, THEMES } from '@/features/settings/model/settingsOptions'
import { Button } from '@/shared/ui/button'
import { applyBackup, readBackup, downloadBackup, clearModelPrefs, normalizeSettings, DEFAULT_SETTINGS, type Settings, type ThemeId } from '@/features/settings/model/settings-model'
import { loadPrefs, type ModelPrefs } from '@/features/harness/model/harnesses'

export interface SettingsDataSectionProps {
  confirmWipe: boolean
  notice: string
  onChange: (next: Settings) => void
  onThemeChange: (theme: ThemeId) => void
  onWipeLibrary: () => Promise<void>
  setConfirmWipe: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setPrefs: React.Dispatch<React.SetStateAction<Record<string, ModelPrefs>>>
  settings: Settings
}

type AssetStats = Awaited<ReturnType<typeof assetStats>>

function storageHint(stats: AssetStats | null) {
  if (!stats) return undefined
  if (stats.files === null) return '当前服务未提供原文件大小'
  return '原文件 ' + stats.files + ' 个 · 共享文件只计一次，不含缩略图和缓存'
}

/** 设置页的数据分区：本机占用，设置的导出与导入，清除对话偏好、清空浏览器旧素材索引和恢复默认设置。 */
export function SettingsDataSection({ confirmWipe, notice, onChange, onThemeChange, onWipeLibrary, setConfirmWipe, setNotice, setPrefs, settings }: SettingsDataSectionProps) {
  // 仅本分区需要素材统计。卸载后忽略迟到的结果，切回时重新读取。
  const [attempt, setAttempt] = useState(0)
  const [stats, setStats] = useState<AssetStats | null>(null)
  const [statsFailed, setStatsFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void assetStats(controller.signal).then((result) => {
      if (!controller.signal.aborted) setStats(result)
    }).catch(() => {
      if (!controller.signal.aborted) setStatsFailed(true)
    })
    return () => controller.abort()
  }, [attempt])
  const onRetryStats = () => {
    setStatsFailed(false)
    setAttempt((n) => n + 1)
  }
  /* 恢复默认改为页内确认，与「清空旧素材索引」一致（原先是浏览器原生 confirm） */
  const [confirmReset, setConfirmReset] = useState(false)
  const backupInputRef = useRef<HTMLInputElement>(null)
  const importButton = useRef<HTMLButtonElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<{ name: string; data: ReturnType<typeof readBackup> } | null>(null)
  const [reading, setReading] = useState(false)
  const [receipt, setReceipt] = useState<{ text: string; failed?: boolean } | null>(null)

  // 预览只存在于本分区，离开后丢弃，选文件本身不改变偏好。
  useEffect(() => {
    if (preview) previewRef.current?.focus()
  }, [preview])

  const onPickBackup = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPreview(null)
    setReading(true)
    setReceipt(null)
    try {
      setPreview({ name: file.name, data: readBackup(await file.text()) })
    } catch (error) {
      setReceipt({ text: errorMessage(error, '无法读取备份文件'), failed: true })
    } finally {
      setReading(false)
    }
  }
  const cancelPreview = () => {
    setPreview(null)
    importButton.current?.focus()
  }
  const confirmImport = () => {
    if (!preview) return
    const { data, name } = preview
    try {
      applyBackup(data)
    } catch (error) {
      setReceipt({ text: errorMessage(error, '导入失败'), failed: true })
      return
    }
    onChange(data.settings)
    onThemeChange(data.settings.theme)
    setPrefs(loadPrefs())
    setConfirmReset(false)
    setConfirmWipe(false)
    setNotice('')
    setReceipt({ text: '已导入 ' + name })
    cancelPreview()
  }
  return (
    <section className="set-sec">
      <SettingsGroup title="本机占用">
        <Row label="素材" hint={storageHint(stats)}>
          {stats ? <span className="num" role="status">{stats.count} 项{stats.bytes !== null && <> · {formatBytes(stats.bytes)}</>}</span>
            : statsFailed ? <span className="fm-hint set-stats-failed" data-tone="error" role="alert"><UiIcon icon={SemIcons.error} size="sm" />读取失败<Button variant="ghost" size="sm" onClick={onRetryStats}>重试</Button></span>
            : <span className="num">读取中…</span>}
        </Row>
        <Row label="设置与偏好" hint="仅存本机，不上传">
          <span className="num">JSON · 约 {settingsBytes()} KB</span>
        </Row>
      </SettingsGroup>

      <SettingsGroup title="备份与恢复">
        <Row label="导出设置" hint="不含素材文件">
          <Button variant="outline" size="sm"
                  onClick={() => {
                    try {
                      setReceipt({ text: '已请求下载 ' + downloadBackup(settings) })
                    } catch {
                      setReceipt({ text: '无法下载设置备份，请重试。', failed: true })
                    }
                  }}>
            导出…
          </Button>
        </Row>
        <Row label="导入设置" hint="先预览，再决定是否替换本机偏好">
          <Button ref={importButton} variant="outline" size="sm" disabled={reading}
                  onClick={() => backupInputRef.current?.click()}>
            {reading ? '读取中…' : preview ? '重新选择…' : '导入…'}
          </Button>
          <input ref={backupInputRef} type="file" accept="application/json,.json" hidden onChange={onPickBackup} />
        </Row>
        {preview && (
          <div className="set-backup-preview" ref={previewRef} role="group" aria-label="设置备份预览" tabIndex={-1}
               onKeyDown={(event) => {
                 if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                   event.stopPropagation()
                   cancelPreview()
                 }
               }}>
            <b><UiIcon icon={SemIcons.database} size="sm" />{preview.name}</b>
            <dl>
              <dt>主题</dt><dd>{THEMES.find((theme) => theme.id === preview.data.settings.theme)?.label}</dd>
              <dt>启动页</dt><dd>{preview.data.settings.startView === 'home' ? '首页' : '我的创作'}</dd>
              <dt>默认模型</dt><dd>{preview.data.settings.model}</dd>
              <dt>对话偏好</dt><dd>{preview.data.modelPrefs ? '使用备份中的偏好' : '保留本机偏好'}</dd>
            </dl>
            <p>将替换本机设置和壁纸，项目与素材不受影响。</p>
            <div className="set-backup-actions">
              <Button variant="ghost" size="sm" onClick={cancelPreview}>取消</Button>
              <Button size="sm" onClick={confirmImport}>确认导入</Button>
            </div>
          </div>
        )}
        {receipt && <NoticeBanner tone={receipt.failed ? 'error' : 'info'} title={receipt.text}
          dismiss={{ label: '关闭备份提示', onClick: () => setReceipt(null) }} />}
      </SettingsGroup>

      <SettingsGroup title="清理">
        <Row label="清除对话偏好" hint="思考强度与上下文上限回到默认（标准 · 64）">
          <Button variant="outline" size="sm"
                  onClick={() => {
                    const had = clearModelPrefs()
                    setPrefs(loadPrefs())
                    setNotice(had ? '对话偏好已清除' : '本来就没有自定义偏好')
                  }}>
            清除
          </Button>
        </Row>
        <Row label="清空浏览器中的旧素材索引"
             hint="仅清除旧版存在浏览器里的素材数据，不删除素材库里的文件。">
          {!confirmWipe
            ? <Button variant="outline" size="sm" onClick={() => { setConfirmReset(false); setConfirmWipe(true) }}>清空…</Button>
            : <Button variant="outline" size="sm" onClick={() => setConfirmWipe(false)}>取消</Button>}
        </Row>
        {/* 与「恢复默认」同一种页内确认块：入口按钮一律 outline，只有最终确认用 destructive */}
        {confirmWipe && (
          <div className="set-hint set-confirm" role="alertdialog" aria-label="确认清空本地素材">
            <p>
              这一步会删除浏览器里的旧素材数据，<b>不影响素材库</b>：
            </p>
            <ul>
              <li>浏览器 IndexedDB 里旧版存的素材文件会被删除，<b>不可撤销</b>；</li>
              <li>素材库（应用管理的目录）里的文件<b>不会</b>被删除，素材页仍然可用；</li>
              <li>如果还有旧素材没迁移，删掉后就再也迁移不过来了。</li>
            </ul>
            <Button variant="destructive" size="sm" onClick={onWipeLibrary}>
              我明白，清空旧索引
            </Button>
          </div>
        )}
        <Row label="恢复默认设置" hint="壁纸与自定义图片也会清除">
          {!confirmReset
            ? <Button variant="outline" size="sm" onClick={() => { setConfirmWipe(false); setConfirmReset(true) }}>恢复默认…</Button>
            : <Button variant="outline" size="sm" onClick={() => setConfirmReset(false)}>取消</Button>}
        </Row>
        {confirmReset && (
          <div className="set-hint set-confirm" role="alertdialog" aria-label="确认恢复默认设置">
            <p>主题、启动页、壁纸（含自定义图片）、引擎与模型都会回到默认值；素材与项目不受影响。</p>
            <Button variant="destructive" size="sm"
                    onClick={() => {
                      const next = normalizeSettings({ ...DEFAULT_SETTINGS })
                      onChange(next)
                      onThemeChange(next.theme)
                      setConfirmReset(false)
                      setNotice('设置已恢复默认')
                    }}>
              恢复默认设置
            </Button>
          </div>
        )}
      </SettingsGroup>
      {notice && <NoticeBanner className="set-notice" tone={/失败/.test(notice) ? 'error' : 'info'} title={notice} />}
    </section>
  )
}
