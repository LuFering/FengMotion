import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Input } from '@/shared/ui/input'
import { toast } from '@/shared/lib/toast'
import type { AsrModelStatus, DesktopAction, DesktopSnapshot, DiskUsage, ServiceKey } from '@/shared/lib/desktopBridge'
import { formatBytes } from '@/features/assets/services/assetApiService'
import { Row, Seg, SettingsGroup } from './SettingsParts'

type Controls = {
  prefs: DesktopSnapshot
  busy: boolean
  run: (action: DesktopAction, key?: string, value?: string | boolean | number) => Promise<boolean>
}
const Context = createContext<Controls | null>(null)

export function DesktopSettings({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<DesktopSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const bridge = window.fengmotion?.desktopSettings
  useEffect(() => {
    let active = true
    void bridge?.('read').then(result => { if (active) setPrefs(result) })
      .catch(() => { if (active) toast('读取桌面偏好失败，已保留原配置') })
    return () => { active = false }
  }, [bridge])

  const run: Controls['run'] = async (action, key, value) => {
    if (!bridge || lock.current) return false
    lock.current = true
    setBusy(true)
    try {
      setPrefs(await bridge(action, key, value))
      if (action === 'test') toast('连接成功')
      if (action === 'secret') toast('已更新凭据，重启应用后生效')
      return true
    } catch {
      toast(action === 'test' ? '连接失败，请检查凭据和网络'
        : key === 'library' ? '请选择素材库以外、有写入权限且没有同名子目录的位置'
        : key === 'proxy' ? '请输入 HTTP、HTTPS 或 SOCKS5 代理地址，不含账号、密码和路径' : '操作失败，请检查本机权限与配置')
      return false
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  return <Context.Provider value={prefs ? { prefs, busy, run } : null}>{children}</Context.Provider>
}

export function CloseBehavior() {
  const ctx = useContext(Context)
  if (!ctx) return null
  return <Row label="关闭窗口时" hint="最小化到托盘可继续后台渲染">
    <Seg ariaLabel="关闭窗口时" value={ctx.prefs.tray ? 'tray' : 'quit'}
      options={[{ value: 'quit', label: '直接退出' }, { value: 'tray', label: '最小化到托盘' }]}
      onChange={v => void ctx.run('set', 'tray', v === 'tray')} />
  </Row>
}

function Switch({ name, label, hint }: { name: 'taskNotifications' | 'updates' | 'autoAsr' | 'reveal' | 'transcribeImports'; label: string; hint: string }) {
  const ctx = useContext(Context)
  if (!ctx) return null
  return <Row label={label} hint={hint}>
    <Checkbox aria-label={label} disabled={ctx.busy} checked={ctx.prefs[name]} onCheckedChange={v => void ctx.run('set', name, v === true)} />
  </Row>
}

export function TaskNotifications() {
  return <Switch name="taskNotifications" label="创作任务提醒" hint="窗口失焦或最小化时，提醒创作完成、需要回复或审批、任务中断。点击通知可返回项目。" />
}

export function UpdatePreference() {
  const ctx = useContext(Context)
  if (!ctx) return null
  return (
    <Switch
      name="updates"
      label="自动检查更新"
      hint={ctx.prefs.packaged
        ? '启动后与每 4 小时后台检查 GitHub Releases，发现新版先在顶部灵动岛提醒'
        : '开发态不执行自动检查，但仍可点击下方「检查更新」预览更新流程'}
    />
  )
}

export function CreationPace() {
  const ctx = useContext(Context)
  if (!ctx?.prefs.managed || !ctx.prefs.pace) return null
  return <Row label="默认创作节奏" hint="重启后用于新项目首轮，工作稿仍需手动出片">
    <Seg ariaLabel="默认创作节奏" value={ctx.prefs.pace} options={[
      { value: 'sketch', label: '先确认方向样帧' }, { value: 'direct', label: '直接出首版' },
    ]} onChange={v => void ctx.run('set', 'pace', v)} />
  </Row>
}

export function AgentTimeout() {
  const ctx = useContext(Context)
  if (!ctx?.prefs.managed) return null
  if (![0, 600, 1800].includes(ctx.prefs.timeout)) {
    return <Row label="单轮超时保护" hint="由环境变量 FENGMOTION_AGENT_TIMEOUT 指定">
      <span className="num">{ctx.prefs.timeout} 秒</span>
    </Row>
  }
  return <Row label="单轮超时保护" hint="限制 Agent 改稿时间，重启后生效">
    <Seg ariaLabel="单轮超时保护" value={String(ctx.prefs.timeout)} options={[
      { value: '0', label: '不设上限' }, { value: '600', label: '10 分钟' }, { value: '1800', label: '30 分钟' },
    ]} onChange={v => void ctx.run('set', 'timeout', Number(v))} />
  </Row>
}

function PathRow({ name, label }: { name: string; label: string }) {
  const ctx = useContext(Context)
  if (!ctx) return null
  const { prefs, run, busy } = ctx
  const folder = name === 'workspace' || name === 'exports' || name === 'library' || name === 'codexHome' || name === 'dshHome'
  const file = name === 'workspace' ? prefs.workspace : name === 'exports' ? prefs.exports
    : name === 'library' ? prefs.library : name === 'codexHome' ? prefs.codexHome : name === 'dshHome' ? prefs.dshHome : prefs.binaries[name]
  const hint = file || (name === 'exports' ? '每次导出时选择位置' : prefs.detected[name] || '自动查找')
  return <Row label={label} hint={hint}>
    {folder && file && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('open', name)}>打开</Button>}
    {name === 'library' && prefs.pendingLibrary === '' && <Button size="sm" variant="outline" disabled={busy}
      onClick={() => void run('pick', 'library')}>迁移…</Button>}
    {name !== 'library' && <>
      {file && (name !== 'workspace' || file !== prefs.defaultWorkspace) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run('reset', name)}>恢复默认</Button>}
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('pick', name)}>{file ? '更改…' : '选择…'}</Button>
    </>}
  </Row>
}

export function EnginePath({ id }: { id: string }) {
  const ctx = useContext(Context)
  const name = id === 'dsh-sdk' ? 'dsh' : id
  if (!ctx?.prefs.managed || !['dsh', 'codex', 'claude', 'opencode'].includes(name)) return null
  return <div className="set-engine-path">
    <PathRow name={name} label="CLI 路径 · 重启后生效" />
    {name === 'dsh' && ctx.prefs.dshHome !== undefined && <PathRow name="dshHome" label="DSH_HOME · 重启后生效" />}
    {name === 'codex' && <PathRow name="codexHome" label="CODEX_HOME · 重启后生效" />}
  </div>
}

function CredentialRow({ name, label }: { name: ServiceKey; label: string }) {
  const ctx = useContext(Context)
  const [editing, setEditing] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  if (!ctx) return null
  const { prefs, run, busy } = ctx
  const state = prefs[name]
  const save = async () => {
    const field = input.current
    if (!field?.value.trim()) return
    const pending = run('secret', name, field.value.trim())
    field.value = ''
    if (await pending) setEditing(false)
  }
  return <div className="set-service">
    <Row label={label} hint={{ empty: '未配置', configured: '已配置', env: '已配置 · 来自环境变量', locked: '系统凭据已锁定' }[state]}>
      {(state === 'configured' || state === 'env') && <Button disabled={busy} size="sm" variant="outline"
        onClick={() => void run('test', name)}>测试连接</Button>}
      {state !== 'env' && prefs.secure && <Button disabled={busy} size="sm" variant="outline"
        onClick={() => setEditing(!editing)}>{editing ? '取消' : state === 'empty' ? '配置…' : '更改…'}</Button>}
    </Row>
    {editing && <div className="set-secret-editor">
      <Input autoFocus ref={input} type="password" autoComplete="new-password" aria-label={label + ' 密钥'} placeholder="输入新凭据" />
      <Button disabled={busy} size="sm" onClick={() => void save()}>保存</Button>
      {state !== 'empty' && <Button disabled={busy} size="sm" variant="ghost"
        onClick={() => void run('secret', name, '').then(ok => { if (ok) setEditing(false) })}>移除凭据</Button>}
    </div>}
  </div>
}

function ProxySettings({ prefs, run, busy }: Controls) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(prefs.proxy ?? '')
  if (!prefs.proxyMode) return null
  const save = async (next: string) => {
    if (await run('set', 'proxy', next)) {
      setEditing(false)
      toast('代理设置已保存，重启应用后生效')
    }
  }
  return <SettingsGroup title="网络代理" badge="重启后生效">
    <Row label="连接方式" hint="用于更新、服务验证、语义检索、GitHub 与模型下载">
      <Seg ariaLabel="连接方式" value={editing ? 'custom' : prefs.proxyMode} options={[
        { value: 'system', label: '跟随系统' }, { value: 'direct', label: '直连' }, { value: 'custom', label: '自定义' },
      ]} onChange={v => v === 'custom' ? setEditing(true) : void save(v)} />
    </Row>
    {(editing || prefs.proxyMode === 'custom') && <div>
      <label className="set-hint" htmlFor="set-proxy">代理地址 · HTTP、HTTPS 或 SOCKS5，不含账号密码</label>
      <div className="set-secret-editor">
        <Input id="set-proxy" value={value} autoComplete="off" placeholder="http://127.0.0.1:7890"
          onChange={e => setValue(e.target.value)} />
        <Button size="sm" disabled={busy || !value.trim() || (prefs.proxyMode === 'custom' && value === prefs.proxy)}
          onClick={() => void save(value.trim())}>保存</Button>
        {(editing || value !== prefs.proxy) && <Button size="sm" variant="ghost" disabled={busy}
          onClick={() => { setEditing(false); setValue(prefs.proxy ?? '') }}>取消</Button>}
      </div>
    </div>}
  </SettingsGroup>
}

function AsrModel({ prefs, run }: Controls) {
  const bridge = window.fengmotion?.asrModels
  const [state, setState] = useState<AsrModelStatus | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState(false)
  const [offline, setOffline] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (!bridge || pending) return
    let active = true
    let timer: number | undefined
    const read = async () => {
      try {
        const next = await bridge('status')
        if (!active) return
        setState(next)
        setOffline(false)
        if (next.downloading) timer = window.setTimeout(read, 2000)
      } catch { if (active) setOffline(true) }
    }
    void read()
    return () => { active = false; window.clearTimeout(timer) }
  }, [bridge, pending, refresh])
  const manage = async (action: 'download' | 'delete') => {
    if (!bridge || pending) return
    setPending(true)
    try {
      setState(await bridge(action))
      if (action === 'delete') toast('已移除离线模型')
    } catch { toast('操作失败，请检查转写工具或等待当前任务完成') }
    finally { setPending(false); setConfirm(false) }
  }
  const status = !bridge ? (prefs.ready === null ? '无法读取' : prefs.ready ? '模型文件齐全' : '未完整下载')
    : offline ? '服务不可用' : !state ? '读取中…' : state.downloading ? '下载中…' : state.ready ? '模型文件齐全'
    : state.failed ? '下载失败' : !state.canDownload ? '缺少下载工具' : '未下载'
  return <>
    <Row label="FireRedASR2 · 中英文" hint="下载约 500 MB，解压后约占 740 MB">
      <span role="status">{status}</span>
      {!offline && state && !state.downloading && (state.ready
        ? <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirm(!confirm)}>{confirm ? '取消' : '删除…'}</Button>
        : state.canDownload && <Button size="sm" variant="outline" disabled={pending}
          onClick={() => void manage('download')}>{state.failed ? '重新下载' : '下载模型'}</Button>)}
      {!state?.downloading && <Button size="sm" variant="ghost" disabled={pending}
        onClick={() => bridge ? setRefresh(v => v + 1) : void run('read')}>刷新</Button>}
    </Row>
    {confirm && state?.ready && <div role="alertdialog" aria-label="移除离线模型" className="set-confirm set-hint">
      <p>仅移除识别模型、词表和语音检测文件。保留已有转写。开启按需下载后，下次使用会重新下载。</p>
      <Button size="sm" variant="destructive" disabled={pending} onClick={() => void manage('delete')}>确认删除模型</Button>
    </div>}
  </>
}

export function ServicesSection() {
  const ctx = useContext(Context)
  if (!ctx) return <p className="set-hint">暂时无法读取桌面配置</p>
  const { prefs, run } = ctx
  return <section className="set-sec">
    <SettingsGroup title="成片导出">
      <PathRow name="exports" label="默认导出目录" />
      <Switch name="reveal" label="导出后显示文件" hint="下载完成后在文件管理器中定位成片" />
    </SettingsGroup>
    {prefs.managed && <>
      <SettingsGroup title="本机渲染" badge="重启后生效">
        {prefs.encoding && <Row label="硬件编码加速" hint="自动模式在设备或画质参数不支持时使用软件编码">
          <Seg ariaLabel="硬件编码加速" value={prefs.encoding} options={[
            { value: 'auto', label: '自动' }, { value: 'software', label: '仅软件' },
          ]} onChange={v => void run('set', 'encoding', v)} />
        </Row>}
        <Row label="渲染并发上限" hint="自动模式下，长片后台预览按可用资源使用 1–3 页，正式出片用 1 页">
          <Seg ariaLabel="渲染并发上限" value={String(prefs.concurrency)}
            options={[{ value: '0', label: '自动' }, ...['1', '2', '3', '4'].map(value => ({ value, label: value }))]}
            onChange={v => void run('set', 'concurrency', Number(v))} />
        </Row>
        <details className="set-paths"><summary>高级路径</summary>
          <PathRow name="chrome" label="Chrome 渲染浏览器" />
          <PathRow name="ffmpeg" label="素材处理 FFmpeg" />
        </details>
      </SettingsGroup>
      <SettingsGroup title="离线语音识别">
        <AsrModel {...ctx} />
        <Switch name="autoAsr" label="按需自动下载" hint="首次转写缺少模型时下载，重启后生效" />
        {prefs.transcribeImports !== undefined && <Switch name="transcribeImports" label="导入素材时自动转写"
          hint="后台识别音视频前 10 分钟的人声，引用时提供转写摘录。重启后生效" />}
      </SettingsGroup>
      <SettingsGroup title="外部服务与密钥" description={prefs.secure
        ? '系统密钥库加密保存。重启后通过环境变量提供给本机后端及其子进程。'
        : '系统密钥库不可用，无法保存新凭据。'}>
        <CredentialRow name="dashscope" label="DashScope 语义检索" />
        <CredentialRow name="github" label="GitHub 技能源" />
      </SettingsGroup>
      <ProxySettings {...ctx} />
    </>}
  </section>
}

export function StorageDirectories() {
  const ctx = useContext(Context)
  if (!ctx?.prefs.managed) return null
  return <SettingsGroup title="存储位置" description="更改工程目录后，重启应用再新建的项目会使用新位置。已有项目不会移动。">
    <PathRow name="workspace" label="新建工程目录" />
    <PathRow name="library" label="素材库目录" />
    {ctx.prefs.pendingLibrary && <Row label="下次启动时迁移至" hint={ctx.prefs.pendingLibrary}>
      <Button size="sm" variant="outline" disabled={ctx.busy} onClick={() => void ctx.run('reset', 'library')}>取消迁移</Button>
    </Row>}
  </SettingsGroup>
}

export function DiskRows() {
  const ctx = useContext(Context)
  const [usage, setUsage] = useState<DiskUsage | null>(null)
  const [failed, setFailed] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState(false)
  const managed = ctx?.prefs.managed
  useEffect(() => {
    if (!managed) return
    let active = true
    void window.fengmotion?.diskUsage?.().then(data => { if (active) setUsage(data) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [managed])
  if (!ctx || !managed) return null
  const scan = async (clear: boolean) => {
    setPending(true)
    try {
      const result = await window.fengmotion!.diskUsage!(clear)
      setUsage(result)
      setFailed(false)
      if (clear) toast('已清理 ' + formatBytes(result.removed))
    } catch { setFailed(true); toast('未能完成磁盘操作，请重试') }
    finally { setPending(false); setConfirm(false) }
  }
  const size = (name: keyof DiskUsage) => failed ? '读取失败' : usage ? formatBytes(usage[name]) : '统计中…'
  return <>
    <Row label="项目工程" hint={'仅统计当前默认目录中带项目标记的工程 · ' + ctx.prefs.activeWorkspace}>
      <span className="num">{size('projects')}</span>
    </Row>
    <Row label="离线语音模型"><span className="num">{size('models')}</span></Row>
    <Row label="渲染与预览缓存" hint="包括打包副本、项目封面与特效预览">
      <span className="num">{size('cache')}</span>
      {failed ? <Button size="sm" disabled={pending} onClick={() => void scan(false)}>重试</Button>
        : <Button size="sm" variant="outline" disabled={!usage?.cache || pending} onClick={() => setConfirm(!confirm)}>{confirm ? '取消' : '清理…'}</Button>}
    </Row>
    {confirm && <div className="set-hint set-confirm" role="alertdialog" aria-label="清理缓存">
      <p>清理可再生成的预览、封面和一天内未使用的渲染打包副本。保留成片与工作稿。</p>
      <Button size="sm" variant="destructive" disabled={pending} onClick={() => void scan(true)}>{pending ? '清理中…' : '确认清理'}</Button>
    </div>}
  </>
}
