import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import '@/features/fx/styles/fx-import.css'
import { studioHttpApi } from '@/api'
import { listTechniques } from '@/features/fx/services/fxApiService'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { toast as emitToast } from '@/shared/lib/toast'

/** 单次最多导入条数（与后端校验一致） */
const MAX_IMPORT = 60

/**
 * 从 GitHub 导入画面源码。
 *
 * 为什么是「粘贴一个仓库地址」而不是「扫描本机目录」：
 * 上一版把「导入来源」做成了扫描本机 capabilities 目录的预览表 ——
 * 用户的心智是「我知道某个 GitHub 仓库里有技能，想拿进来」，
 * 而本机目录对他不可见、不可选，也不知道扫了什么。地址才是唯一自然的入口。
 *
 * 识别规则来自仓库自身的约定，不猜：技能仓库的通行约定是一个目录一份
 * SKILL.md，开头一段 front matter 写 name / description。这里只认这个约定：
 * 拉文件树 → 找 SKILL.md → 读 front matter。没有 front matter 的 SKILL.md
 * 仍然算技能（目录名就是名字），但描述如实留空，不从正文里编一句话。
 *
 * 边界：只读 GitHub 的公开接口，不下载仓库、不执行仓库里的任何代码；
 * 识别与导入分成两步，勾选之后才提交。
 */

type RepoRef = { owner: string; repo: string; branch?: string; subPath?: string }

/** 从各种 GitHub 链接形态里取出 owner/repo 与可选的分支、子目录 */
function parseRepoUrl(raw: string): RepoRef | null {
  const text = raw.trim()
  if (!text) return null
  /* 允许直接粘贴 owner/repo —— 用户经常只记得这个 */
  const bare = /^([A-Za-z0-9-_.]+)\/([A-Za-z0-9-_.]+)$/.exec(text)
  if (bare) return { owner: bare[1], repo: bare[2].replace(/\.git$/, '') }
  let url: URL
  try {
    url = new URL(text.startsWith('http') ? text : `https://${text}`)
  } catch {
    return null
  }
  if (!/^(www\.)?github\.com$/.test(url.hostname)) return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length < 2) return null
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/, '')
  /* /tree/<branch>/<path...> 与 /blob/<branch>/<path> 都要能识别 */
  if (parts[2] === 'tree' || parts[2] === 'blob') {
    return { owner, repo, branch: parts[3], subPath: parts.slice(4).join('/') || undefined }
  }
  return { owner, repo }
}

type FileType = 'tsx' | 'skill' | 'style'
type ImportKind = 'component' | 'shot' | 'style'
/** 后端识别的角色：演示页与注册合成的入口导进特效库对 Agent 没用，默认不勾选 */
type FileRole = 'component' | 'demo' | 'entry'

type SkillItem = {
  id: string
  name: string
  description: string
  path: string
  category: string
  action: 'add' | 'update' | 'possible_duplicate'
  fileType: FileType
  kind: ImportKind
  role: FileRole
  roleNote: string
  tooLarge: boolean
}

const ROLE_LABEL: Record<FileRole, string> = { component: '', demo: '演示', entry: '入口' }

const KIND_OPTIONS = [
  { value: 'component', label: '组件特效' },
  { value: 'shot', label: '镜头' },
  { value: 'style', label: '创作风格' },
]

const FILE_TYPE_LABEL: Record<FileType, string> = { tsx: 'TSX', skill: 'SKILL.md', style: 'style.json' }

/** 默认类型与后端 kindOf 一致：TSX → 组件特效，其余 → 创作风格 */
function defaultKind(type: FileType): ImportKind {
  return type === 'tsx' ? 'component' : 'style'
}

type Phase = 'idle' | 'scanning' | 'done'

/** 后端 /scan 返回的一条文件（第九轮 N-FE-C：GitHub 由后端下载一次仓库 zip，浏览器不再直连） */
type ScanFile = {
  id: string
  path: string
  fileType: FileType
  role: FileRole
  roleNote: string | null
  name: string
  description: string
  category: string
  tooLarge: boolean
}
type ScanResponse = { owner: string; repo: string; commit: string; ref: string | null; files: ScanFile[] }

/** 识别与导入都要下载 / 打包，比普通请求慢；给足时间，超时再如实报 */
const SCAN_TIMEOUT_MS = 120_000
const IMPORT_TIMEOUT_MS = 150_000

/** 后端错误已是中文白话；这里只补网络不通时的说法，不露出内部变量名 */
function importError(e: unknown, fallback: string): string {
  const message = e instanceof Error ? e.message : ''
  const code = (e as { code?: string } | null)?.code
  if (code === 'network_error' || /Failed to fetch|NetworkError/i.test(message)) return '连不上本机服务，请确认 FengMotion 正在运行后重试。'
  if (code === 'timeout') return 'GitHub 下载太慢，已超时。可以稍后重试，或粘贴子目录链接缩小范围。'
  /* 私有仓库 / 限流提示里的环境变量名对用户没有意义，换成能照着做的话 */
  return (message || fallback).replace(/（?[^（）]*FENGMOTION_GITHUB_TOKEN[^（）]*）?/g, '').replace(/[，,]\s*$/, '') || fallback
}


interface ImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: () => void
}

export function CapabilityImportDialog(props: ImportDialogProps) {
  return props.open ? <ImportSession {...props} /> : null
}

function ImportSession({ open, onOpenChange, onImported }: ImportDialogProps) {
  const [url, setUrl] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [repoName, setRepoName] = useState('')
  /* commit 用于取文件与提交；branchName 只用于显示（40 位 commit 对人没有意义） */
  const [branch, setBranch] = useState('')
  const [branchName, setBranchName] = useState('')
  /* 识别时的仓库：导入时用它，不再重新解析输入框——识别后改了地址也不会拿新仓库配旧 commit */
  const [scannedRef, setScannedRef] = useState<RepoRef | null>(null)
  const [busy, setBusy] = useState(false)
  /* 导入时逐个读取源码的进度；提交到后端那一段为 null */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const scanRequest = useRef<AbortController | null>(null)
  useEffect(() => () => scanRequest.current?.abort(), [])

  async function scan() {
    const ref = parseRepoUrl(url)
    if (!ref) {
      setError('无法识别这个地址。请粘贴形如 https://github.com/owner/repo 的仓库链接。')
      setPhase('idle')
      return
    }
    const request = new AbortController()
    scanRequest.current?.abort()
    scanRequest.current = request
    setPhase('scanning')
    setError('')
    setSkills([])
    setSelected([])
    try {
      /* 后端下载一次仓库 zip 并识别；浏览器不直连 GitHub（第九轮 N-FE-C） */
      const [scanned, existing] = await Promise.all([
        studioHttpApi().http.post<ScanResponse>('/fx-techniques/github/scan',
          { owner: ref.owner, repo: ref.repo, ref: ref.branch ?? null, subPath: ref.subPath ?? null },
          { timeoutMs: SCAN_TIMEOUT_MS, signal: request.signal }),
        listTechniques(),
      ])
      if (request.signal.aborted) return
      const known = new Set(existing.map((item) => item.id))
      const withAction = scanned.files.map((file): SkillItem => {
        const possibleDuplicate = existing.some((item) => item.sourceProject?.toLowerCase() === ref.repo.toLowerCase() && item.sourcePath === file.path && !item.sourceUrl)
        return {
          id: file.id, name: file.name || file.path.split('/').pop() || file.path, description: file.description ?? '', category: file.category ?? '',
          path: file.path, fileType: file.fileType, kind: defaultKind(file.fileType), role: file.role, roleNote: file.roleNote ?? '', tooLarge: file.tooLarge,
          action: known.has(file.id) ? 'update' : possibleDuplicate ? 'possible_duplicate' : 'add',
        }
      })

      /* 列表顺序：组件在前、演示 / 入口其后；组内新增在前、更新其次、可能重复最后，同组按路径 */
      const rank = { add: 0, update: 1, possible_duplicate: 2 } as const
      const roleRank = { component: 0, demo: 1, entry: 2 } as const
      withAction.sort((a, b) => roleRank[a.role] - roleRank[b.role] || rank[a.action] - rank[b.action] || a.path.localeCompare(b.path))
      setRepoName(`${scanned.owner}/${scanned.repo}`)
      setBranch(scanned.commit)
      setBranchName(scanned.ref ?? '默认分支')
      setScannedRef(ref)
      setSkills(withAction)
      /* 默认只选新增的组件（最多 MAX_IMPORT 条）；演示 / 入口、更新、超大的都不默认勾选 */
      setSelected(withAction.filter((s) => s.action === 'add' && s.role === 'component' && !s.tooLarge).slice(0, MAX_IMPORT).map((s) => s.id))
      setPhase('done')
    } catch (e) {
      if (request.signal.aborted) return
      setError(importError(e, '识别失败，请重试。'))
      setPhase('idle')
    }
  }

  async function confirm() {
    if (selected.length === 0) return
    setBusy(true)
    const picked = skills.filter((s) => selected.includes(s.id))
    setError('')
    setProgress({ done: 0, total: picked.length })
    try {
      if (picked.length > MAX_IMPORT) throw new Error(`每次最多导入 ${MAX_IMPORT} 个文件，请减少选择后分批导入。`)
      const ref = scannedRef
      if (!ref || !/^[0-9a-f]{40}$/.test(branch)) throw new Error('仓库信息已失效，请重新识别')
      if (picked.some((item) => item.tooLarge)) throw new Error('有文件超过 300 KB，不能导入，请取消勾选。')
      /* 源码由后端从识别时的缓存读：浏览器只发路径；TSX 会连同引用的同仓库文件合成单文件 */
      const files = picked.map((item) => ({ path: item.path, kind: item.kind }))
      setProgress(null)
      const result = await studioHttpApi().http.post<{ imported: number; bundled?: number }>('/fx-techniques/github/import',
        { owner: ref.owner, repo: ref.repo, commit: branch, files }, { timeoutMs: IMPORT_TIMEOUT_MS })
      onOpenChange(false)
      onImported()
      const tsx = picked.filter((item) => item.fileType === 'tsx').length
      /* 走全局轻提示总线；原先直接派发字符串，接收方要的是 { id, text }，提示框是空的 */
      emitToast(`已从 ${repoName} 导入 ${result.imported} 条${tsx ? '，预览静帧在后台生成' : ''}`)
    } catch (e) {
      setError(importError(e, '导入失败，请重试。'))
    } finally { setBusy(false); setProgress(null) }
  }

  /* 新增只数组件；演示 / 入口单列，说明它们默认不选（第九轮 N-FE-C） */
  const adds = skills.filter((s) => s.action === 'add' && s.role === 'component').length
  const extras = skills.filter((s) => s.role !== 'component').length
  const updates = skills.filter((s) => s.action === 'update').length
  const dups = skills.filter((s) => s.action === 'possible_duplicate').length
  const selectable = skills.filter((s) => s.action !== 'possible_duplicate' && !s.tooLarge)
  const target = selectable.slice(0, MAX_IMPORT)
  const allChecked = target.length > 0 && target.every((s) => selected.includes(s.id))
  /* 识别后又改了地址：结果属于旧仓库，导入前必须重新识别 */
  const now = parseRepoUrl(url)
  const stale = phase === 'done' && !!scannedRef && (!now || now.owner !== scannedRef.owner || now.repo !== scannedRef.repo || now.branch !== scannedRef.branch || now.subPath !== scannedRef.subPath)
  const overLimit = selected.length > MAX_IMPORT
  const toggle = (s: SkillItem) => {
    if (s.action === 'possible_duplicate' || s.tooLarge || busy) return
    setSelected((prev) => (prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id]))
  }
  const footNote = busy
    ? (progress ? `正在读取源码 ${progress.done} / ${progress.total}…` : '正在保存到特效库…')
    : stale ? '地址已修改，请重新识别'
    : overLimit ? `每次最多导入 ${MAX_IMPORT} 个，请减少选择`
    : phase === 'done' ? `已选 ${selected.length} / ${selectable.length}`
    : phase === 'scanning' ? '正在识别…' : '粘贴地址后识别，再选择要导入的文件'

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent className="fxi-dlg" onOpenAutoFocus={e => { e.preventDefault(); inputRef.current?.focus() }} showCloseButton aria-describedby={undefined} data-phase={phase}>
        <div className="fxi-head">
          <DialogTitle className="fxi-title">从 GitHub 导入</DialogTitle>
          <p className="fxi-sub">粘贴公开仓库地址，识别其中的特效源码与技能说明，勾选后保存到特效库。</p>
        </div>

        <div className="fxi-body">
          <div className="fxi-field">
            <label className="fxi-label" htmlFor="fxi-url">仓库地址</label>
            <div className="fxi-row">
              <input
                id="fxi-url"
                ref={inputRef}
                className="fxi-input"
                value={url}
                spellCheck={false}
                autoComplete="off"
                placeholder="https://github.com/owner/repo 或 owner/repo"
                aria-invalid={error && phase === 'idle' ? true : undefined}
                disabled={busy}
                onChange={(e) => { setUrl(e.target.value); if (error) setError('') }}
                onKeyDown={(e) => { if (e.key === 'Enter' && phase !== 'scanning' && !busy && url.trim()) void scan() }}
              />
              <button type="button" className="fxi-go" data-secondary={(phase === 'done' && !stale) || undefined}
                      disabled={phase === 'scanning' || busy || !url.trim()} onClick={() => void scan()}>
                {phase === 'scanning' ? <><span className="fxi-spin" aria-hidden="true" />识别中</> : phase === 'done' ? '重新识别' : '识别文件'}
              </button>
            </div>
            {phase === 'idle' && <p className="fxi-hint">也可以粘贴带分支或子目录的 /tree/ 链接，只识别该目录。</p>}
          </div>

          {error && <NoticeBanner className="fxi-error" tone="error" title={error} />}

          {phase === 'scanning' && (
            /* 骨架沿用结果行的版式，识别完不跳 */
            <div className="fxi-result" role="status" aria-label="正在读取仓库文件列表">
              <div className="fxi-summary"><span className="fm-skeleton-line" style={{ width: 180, height: 10 }} /></div>
              <ul className="fxi-list" aria-hidden="true">
                {[62, 48, 70].map((w) => (
                  <li key={w} className="fxi-item fxi-skel">
                    <span className="fxi-skel-box" />
                    <div className="fxi-item-main">
                      <span className="fm-skeleton-line" style={{ width: `${w * 0.5}%`, height: 10 }} />
                      <span className="fm-skeleton-line" style={{ width: `${w}%`, height: 8 }} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {phase === 'idle' && !error && (
            <dl className="fxi-types" aria-label="可识别的文件">
              <div><dt>.tsx</dt><dd>Remotion 组件源码，默认导入为组件特效，后台生成预览静帧</dd></div>
              <div><dt>SKILL.md</dt><dd>技能说明，读取开头的 name / description，默认导入为创作风格</dd></div>
              <div><dt>style.json</dt><dd>风格配置，默认导入为创作风格</dd></div>
              <p className="fxi-types-note">只保存所选文件，不执行仓库代码；每条可改「导入为」，每次最多 {MAX_IMPORT} 个。</p>
            </dl>
          )}

          {phase === 'done' && (
            <div className="fxi-result" data-stale={stale || undefined}>
              <div className="fxi-summary">
                <span className="fxi-repo"><b>{repoName}</b>{branchName && <span className="fxi-branch">{branchName}</span>}</span>
                <span className="fxi-counts">
                  {skills.length} 个文件 · 新增 <b>{adds}</b>{updates > 0 && <> · 更新 <b>{updates}</b></>}{dups > 0 && <> · 需核对 <b>{dups}</b></>}{extras > 0 && <> · 演示 / 入口 <b>{extras}</b>（默认不选）</>}
                </span>
                <button type="button" className="fxi-selectall" disabled={busy || selectable.length === 0}
                        onClick={() => setSelected(allChecked ? [] : target.map((s) => s.id))}>
                  {allChecked ? '取消全选' : selectable.length > MAX_IMPORT ? `选择前 ${MAX_IMPORT} 个` : '全选'}
                </button>
              </div>
              <ul className="fxi-list">
                {skills.map((s) => {
                  const on = selected.includes(s.id)
                  const dup = s.action === 'possible_duplicate' || s.tooLarge
                  return (
                    <li key={s.id} className="fxi-item" data-on={on || undefined} data-dup={dup || undefined} onClick={() => toggle(s)}>
                      <span onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={on} disabled={dup || busy} aria-label={`选择 ${s.name}`} onCheckedChange={() => toggle(s)} />
                      </span>
                      <div className="fxi-item-main">
                        <div className="fxi-item-top">
                          <span className="fxi-item-name" title={s.name}>{s.name}</span>
                          {/* 新增是常态不标；只标需要注意的：更新会覆盖已有条目、可能重复不可选 */}
                          {s.action === 'update' && <span className="fxi-tag" data-kind="update" title="已导入过，导入会覆盖原条目">更新</span>}
                          {dup && <span className="fxi-tag" data-kind="dup" title="库里已有同项目同路径的本地条目">可能重复</span>}
                          {s.role !== 'component' && <span className="fxi-tag" data-kind="role" title={s.roleNote || undefined}>{ROLE_LABEL[s.role]}</span>}
                          {s.tooLarge && <span className="fxi-tag" data-kind="dup" title="单个文件上限 300 KB">超过 300 KB</span>}
                          {s.category && s.category !== s.name && <span className="fxi-cat">{s.category}</span>}
                        </div>
                        {s.description && <span className="fxi-item-desc" title={s.description}>{s.description}</span>}
                        {s.role !== 'component' && s.roleNote && <span className="fxi-item-note">{s.roleNote}</span>}
                        <span className="fxi-item-src"><em>{FILE_TYPE_LABEL[s.fileType]}</em>{s.path}</span>
                      </div>
                      <span className="fxi-kind" onClick={(e) => e.stopPropagation()}>
                        <MenuSelect
                          label="导入为"
                          value={s.kind}
                          options={KIND_OPTIONS}
                          ariaLabel={`${s.name} 导入为`}
                          align="end"
                          quiet
                          disabled={dup || busy}
                          onChange={(v) => setSkills((prev) => prev.map((x) => (x.id === s.id ? { ...x, kind: v as ImportKind } : x)))}
                        />
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>

        <div className="fxi-foot">
          <span className="fxi-foot-n" data-warn={(stale || overLimit) || undefined} aria-live="polite">
            {busy && <span className="fxi-spin" aria-hidden="true" />}{footNote}
          </span>
          <span className="fxi-spacer" />
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>取消</Button>
          {phase === 'done' && (
            <Button size="sm" disabled={busy || stale || overLimit || selected.length === 0} onClick={() => void confirm()}>
              {busy ? '导入中…' : `导入 ${selected.length} 个`}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
